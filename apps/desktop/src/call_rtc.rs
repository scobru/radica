//! The `rust` call backend (TASK-084): webrtc-rs with `cpal` capture and playback, audio only, for webviews without
//! WebRTC (Linux) and for those who choose it. No audio passes through the webview. Ported from spore's `rtc.rs`: one
//! offer and one answer, each with all candidates (no trickle), same STUN, no TURN.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample as _, SampleFormat, SizedSample};
use rtc::ice::mdns::MulticastDnsMode;
use rtc::media::Sample;
use rtc::media_stream::MediaStreamTrack;
use rtc::peer_connection::configuration::media_engine::MIME_TYPE_OPUS;
use rtc::rtp_transceiver::rtp_sender::{
    RTCRtpCodec, RTCRtpCodecParameters, RTCRtpCodingParameters, RTCRtpEncodingParameters,
    RtpCodecKind,
};
use tokio::sync::{mpsc, oneshot, watch};
use webrtc::media_stream::track_local::TrackLocal;
use webrtc::media_stream::track_local::static_sample::TrackLocalStaticSample;
use webrtc::media_stream::track_remote::{TrackRemote, TrackRemoteEvent};
use webrtc::peer_connection::{
    MediaEngine, PeerConnection, PeerConnectionBuilder, PeerConnectionEventHandler,
    RTCConfigurationBuilder, RTCIceGatheringState, RTCIceServer, RTCPeerConnectionState,
    RTCSessionDescription, Registry, SettingEngineBuilder, register_default_interceptors,
};

const STUN: &str = "stun:stun.l.google.com:19302";
const RATE: u32 = 48_000;
/// 20 ms of mono audio, what Opus frames carry.
const FRAME: usize = 960;
const GATHER_TIMEOUT: Duration = Duration::from_secs(4);
const LOST_TIMEOUT: Duration = Duration::from_secs(15);
/// Gaps longer than this many lost packets are not concealed.
const MAX_CONCEALED: u16 = 5;

/// What the engine tells the page and the call window (`call::Relay::engine_event`).
#[derive(Debug, PartialEq)]
pub enum Event {
    Offer(String),
    Answer(String),
    Connected,
    Disconnected,
    Failed,
    Error(String),
}

enum Cmd {
    Answer(String),
    Mute(bool),
}

/// One call's audio. Dropping it hangs up and releases the microphone.
pub struct Engine {
    cmds: mpsc::UnboundedSender<Cmd>,
    _stop: oneshot::Sender<()>,
}

/// The microphone and speaker as the session sees them: 48 kHz mono.
struct Io {
    mic: mpsc::Receiver<Vec<i16>>,
    speaker: Box<dyn FnMut(&[i16]) + Send>,
}

impl Engine {
    /// A caller's engine (`offer` None, which emits `Offer`) or a callee's, which answers `offer`. Turns the
    /// microphone on: a callee's is started only after Accept.
    pub fn start(offer: Option<String>, emit: impl Fn(Event) + Send + 'static) -> Engine {
        Self::spawn(offer, "0.0.0.0:0", vec![STUN.into()], devices, emit)
    }

    pub fn accept(&self, answer: String) {
        let _ = self.cmds.send(Cmd::Answer(answer));
    }

    pub fn set_muted(&self, on: bool) {
        let _ = self.cmds.send(Cmd::Mute(on));
    }

    /// `open` runs on the engine's own thread: `cpal` streams cannot leave the one that made them.
    fn spawn<G>(
        offer: Option<String>,
        bind: &'static str,
        stun: Vec<String>,
        open: impl FnOnce() -> Result<(Io, G), String> + Send + 'static,
        emit: impl Fn(Event) + Send + 'static,
    ) -> Engine {
        let (cmds, commands) = mpsc::unbounded_channel();
        let (stop, stopped) = oneshot::channel();
        std::thread::spawn(move || {
            let (io, _streams) = match open() {
                Ok(x) => x,
                Err(e) => return emit(Event::Error(e)),
            };
            let runtime = tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build();
            match runtime {
                Ok(runtime) => runtime.block_on(async {
                    tokio::select! {
                        _ = stopped => {}
                        r = session(offer, bind, stun, io, commands, &emit) => {
                            if let Err(e) = r {
                                emit(Event::Error(e));
                            }
                        }
                    }
                }),
                Err(e) => emit(Event::Error(e.to_string())),
            }
        });
        Engine { cmds, _stop: stop }
    }
}

enum Net {
    State(RTCPeerConnectionState),
    Rtp(u16, bytes::Bytes),
}

struct Handler {
    gathered: watch::Sender<bool>,
    events: mpsc::UnboundedSender<Net>,
}

#[async_trait::async_trait]
impl PeerConnectionEventHandler for Handler {
    async fn on_ice_gathering_state_change(&self, state: RTCIceGatheringState) {
        if state == RTCIceGatheringState::Complete {
            let _ = self.gathered.send(true);
        }
    }

    async fn on_connection_state_change(&self, state: RTCPeerConnectionState) {
        let _ = self.events.send(Net::State(state));
    }

    async fn on_track(&self, track: Arc<dyn TrackRemote>) {
        let events = self.events.clone();
        tokio::spawn(async move {
            while let Some(event) = track.poll().await {
                match event {
                    TrackRemoteEvent::OnRtpPacket(p) => {
                        if events
                            .send(Net::Rtp(p.header.sequence_number, p.payload))
                            .is_err()
                        {
                            break;
                        }
                    }
                    TrackRemoteEvent::OnEnded => break,
                    _ => {}
                }
            }
        });
    }
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn opus_codec() -> RTCRtpCodec {
    RTCRtpCodec {
        mime_type: MIME_TYPE_OPUS.to_owned(),
        clock_rate: RATE,
        channels: 2, // how Opus is always named in SDP, mono or not
        sdp_fmtp_line: "minptime=10;useinbandfec=1".to_owned(),
        rtcp_feedback: vec![],
    }
}

/// The session runs until the connection is lost for good; the caller of `block_on` cancels it to hang up.
async fn session(
    offer: Option<String>,
    bind: &str,
    stun: Vec<String>,
    mut io: Io,
    mut commands: mpsc::UnboundedReceiver<Cmd>,
    emit: &impl Fn(Event),
) -> Result<(), String> {
    let (gathered, mut is_gathered) = watch::channel(false);
    let (events, mut network) = mpsc::unbounded_channel();

    // Opus and nothing else: a video offer gets its video refused
    let mut media = MediaEngine::default();
    media
        .register_codec(
            RTCRtpCodecParameters {
                rtp_codec: opus_codec(),
                payload_type: 111,
            },
            RtpCodecKind::Audio,
        )
        .map_err(err)?;
    let registry = register_default_interceptors(Registry::new(), &mut media).map_err(err)?;
    let ice_servers = if stun.is_empty() {
        vec![]
    } else {
        vec![RTCIceServer {
            urls: stun,
            ..Default::default()
        }]
    };
    let pc = PeerConnectionBuilder::new()
        .with_configuration(
            RTCConfigurationBuilder::new()
                .with_ice_servers(ice_servers)
                .build(),
        )
        .with_media_engine(media)
        .with_interceptor_registry(registry)
        // WebView2 and browsers hide LAN addresses behind .local names: resolve them, without revealing ours
        .with_setting_engine(
            SettingEngineBuilder::new()
                .with_multicast_dns_mode(MulticastDnsMode::QueryOnly)
                .with_multicast_dns_timeout(Some(Duration::from_secs(5)))
                .build(),
        )
        .with_handler(Arc::new(Handler { gathered, events }))
        .with_udp_addrs(vec![bind.to_string()])
        .build()
        .await
        .map_err(err)?;

    let ssrc = {
        use std::hash::{BuildHasher, RandomState};
        RandomState::new().hash_one(Instant::now()) as u32
    };
    let track = Arc::new(
        TrackLocalStaticSample::new(
            Instant::now(),
            MediaStreamTrack::new(
                "radica-call".to_owned(),
                format!("audio-{ssrc}"),
                "Radica call".to_owned(),
                RtpCodecKind::Audio,
                vec![RTCRtpEncodingParameters {
                    rtp_coding_parameters: RTCRtpCodingParameters {
                        ssrc: Some(ssrc),
                        ..Default::default()
                    },
                    codec: opus_codec(),
                    ..Default::default()
                }],
            ),
        )
        .map_err(err)?,
    );

    let answering = offer.is_some();
    if let Some(sdp) = offer {
        let offer = RTCSessionDescription::offer(sdp).map_err(err)?;
        pc.set_remote_description(offer).await.map_err(err)?;
    }
    let sender = pc
        .add_track(track.clone() as Arc<dyn TrackLocal>)
        .await
        .map_err(err)?;
    let local = if answering {
        pc.create_answer(None).await.map_err(err)?
    } else {
        pc.create_offer(None).await.map_err(err)?
    };
    pc.set_local_description(local).await.map_err(err)?;
    // after the timeout, whatever candidates there are
    let _ = tokio::time::timeout(GATHER_TIMEOUT, is_gathered.wait_for(|done| *done)).await;
    let sdp = pc.local_description().await.ok_or("no local description")?;
    emit(if answering {
        Event::Answer(sdp.sdp)
    } else {
        Event::Offer(sdp.sdp)
    });

    let mut encoder =
        opus::Encoder::new(RATE, opus::Channels::Mono, opus::Application::Voip).map_err(err)?;
    let mut decoder = opus::Decoder::new(RATE, opus::Channels::Mono).map_err(err)?;
    let mut pcm: Vec<i16> = Vec::new();
    let mut packet = [0u8; 4000];
    let mut heard = [0i16; FRAME * 6]; // room for Opus' longest frame, 120 ms
    let mut payload_type = None;
    let mut expected: Option<u16> = None;
    let mut muted = false;
    let mut lost: Option<tokio::time::Instant> = None;
    loop {
        tokio::select! {
            command = commands.recv() => match command {
                Some(Cmd::Answer(sdp)) => {
                    let answer = RTCSessionDescription::answer(sdp).map_err(err)?;
                    pc.set_remote_description(answer).await.map_err(err)?;
                }
                Some(Cmd::Mute(on)) => muted = on,
                None => break,
            },
            Some(chunk) = io.mic.recv() => {
                pcm.extend(chunk);
                while pcm.len() >= FRAME {
                    let mut frame: Vec<i16> = pcm.drain(..FRAME).collect();
                    // silence, not a gap: the other side's jitter buffer keeps its clock
                    if muted {
                        frame.fill(0);
                    }
                    if payload_type.is_none() {
                        // known once both descriptions are in
                        payload_type = sender.get_parameters().await.ok()
                            .and_then(|p| p.rtp_parameters.codecs.first().map(|c| c.payload_type));
                    }
                    let Some(pt) = payload_type else { continue };
                    let len = encoder.encode(&frame, &mut packet).map_err(err)?;
                    let sample = Sample {
                        data: bytes::Bytes::copy_from_slice(&packet[..len]),
                        duration: Duration::from_millis(20),
                        ..Sample::new(Instant::now())
                    };
                    // fails until the connection is up: that audio is not wanted later
                    let _ = track.sample_writer(ssrc, pt).write_sample(&sample).await;
                }
            }
            Some(event) = network.recv() => match event {
                Net::State(RTCPeerConnectionState::Connected) => {
                    lost = None;
                    emit(Event::Connected);
                }
                Net::State(RTCPeerConnectionState::Disconnected) => {
                    lost = Some(tokio::time::Instant::now() + LOST_TIMEOUT);
                    emit(Event::Disconnected);
                }
                Net::State(RTCPeerConnectionState::Failed) => {
                    emit(Event::Failed);
                    break;
                }
                Net::State(_) => {}
                Net::Rtp(seq, payload) => {
                    if let Some(expected) = expected {
                        let gap = seq.wrapping_sub(expected);
                        if gap >= 0x8000 {
                            continue; // late or duplicate: its slot has been played
                        }
                        // conceal short losses (Opus PLC) instead of a click
                        for _ in 0..gap.min(MAX_CONCEALED) {
                            if let Ok(n) = decoder.decode(&[], &mut heard[..FRAME], false) {
                                (io.speaker)(&heard[..n]);
                            }
                        }
                    }
                    expected = Some(seq.wrapping_add(1));
                    // an undecodable packet is the other side's problem: skip it
                    if let Ok(n) = decoder.decode(&payload, &mut heard, false) {
                        (io.speaker)(&heard[..n]);
                    }
                }
            },
            _ = tokio::time::sleep_until(lost.unwrap_or_else(tokio::time::Instant::now)), if lost.is_some() => {
                emit(Event::Failed);
                break;
            }
        }
    }
    pc.close().await.map_err(err)
}

/// Linear resampling of a stream given in pieces.
struct Resampler {
    /// Input samples per output sample.
    step: f64,
    /// The next output's position, counted from `last`.
    pos: f64,
    last: f32,
}

impl Resampler {
    fn new(from: u32, to: u32) -> Self {
        Resampler {
            step: from as f64 / to as f64,
            pos: 1.0,
            last: 0.0,
        }
    }

    fn run(&mut self, input: &[f32]) -> Vec<f32> {
        let mut out = Vec::with_capacity((input.len() as f64 / self.step) as usize + 1);
        while self.pos < input.len() as f64 {
            let i = self.pos as usize;
            let a = if i == 0 { self.last } else { input[i - 1] };
            out.push(a + (input[i] - a) * (self.pos - i as f64) as f32);
            self.pos += self.step;
        }
        self.pos -= input.len() as f64;
        if let Some(&last) = input.last() {
            self.last = last;
        }
        out
    }
}

fn stream_error(e: cpal::StreamError) {
    eprintln!("Radica: call audio stream error: {e}");
}

fn capture<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    mut hear: impl FnMut(Vec<f32>) + Send + 'static,
) -> Result<cpal::Stream, cpal::BuildStreamError>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let channels = config.channels.max(1) as usize;
    device.build_input_stream(
        config,
        move |data: &[T], _| {
            hear(
                data.chunks(channels)
                    .map(|f| f.iter().map(|&s| s.to_sample::<f32>()).sum::<f32>() / channels as f32)
                    .collect(),
            )
        },
        stream_error,
        None,
    )
}

fn playback<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    queue: Arc<Mutex<VecDeque<f32>>>,
) -> Result<cpal::Stream, cpal::BuildStreamError>
where
    T: SizedSample + FromSample<f32>,
{
    let channels = config.channels.max(1) as usize;
    device.build_output_stream(
        config,
        move |data: &mut [T], _| {
            let Ok(mut queue) = queue.lock() else { return };
            for frame in data.chunks_mut(channels) {
                let s = T::from_sample(queue.pop_front().unwrap_or(0.0));
                frame.fill(s);
            }
        },
        stream_error,
        None,
    )
}

/// The default microphone and speaker, running.
fn devices() -> Result<(Io, (cpal::Stream, cpal::Stream)), String> {
    let host = cpal::default_host();
    let mic = host
        .default_input_device()
        .ok_or("No microphone was found")?;
    let speaker = host.default_output_device().ok_or("No speaker was found")?;
    let no_mic = |e: &dyn std::fmt::Display| format!("Could not open the microphone: {e}");
    let no_speaker = |e: &dyn std::fmt::Display| format!("Could not open the speaker: {e}");

    let supported = mic.default_input_config().map_err(|e| no_mic(&e))?;
    let format = supported.sample_format();
    let config: cpal::StreamConfig = supported.into();
    // a full queue drops audio: nothing old is sent later
    let (heard, mic_rx) = mpsc::channel(16);
    let mut up = Resampler::new(config.sample_rate.0, RATE);
    let hear = move |mono: Vec<f32>| {
        let pcm = up.run(&mono).iter().map(|s| s.to_sample::<i16>()).collect();
        let _ = heard.try_send(pcm);
    };
    let input = match format {
        SampleFormat::F32 => capture::<f32>(&mic, &config, hear),
        SampleFormat::I16 => capture::<i16>(&mic, &config, hear),
        SampleFormat::U16 => capture::<u16>(&mic, &config, hear),
        other => return Err(no_mic(&format!("unsupported format {other:?}"))),
    }
    .map_err(|e| no_mic(&e))?;

    let supported = speaker
        .default_output_config()
        .map_err(|e| no_speaker(&e))?;
    let format = supported.sample_format();
    let config: cpal::StreamConfig = supported.into();
    let queue = Arc::new(Mutex::new(VecDeque::new()));
    let output = match format {
        SampleFormat::F32 => playback::<f32>(&speaker, &config, queue.clone()),
        SampleFormat::I16 => playback::<i16>(&speaker, &config, queue.clone()),
        SampleFormat::U16 => playback::<u16>(&speaker, &config, queue.clone()),
        other => return Err(no_speaker(&format!("unsupported format {other:?}"))),
    }
    .map_err(|e| no_speaker(&e))?;

    let rate = config.sample_rate.0 as usize;
    let mut down = Resampler::new(RATE, config.sample_rate.0);
    let play = move |pcm: &[i16]| {
        let mono: Vec<f32> = pcm.iter().map(|s| s.to_sample::<f32>()).collect();
        let samples = down.run(&mono);
        if let Ok(mut queue) = queue.lock() {
            queue.extend(samples);
            // over 300 ms behind: skip to the last 60 ms
            if queue.len() > rate * 3 / 10 {
                let old = queue.len() - rate * 6 / 100;
                queue.drain(..old);
            }
        }
    };

    input.play().map_err(|e| no_mic(&e))?;
    output.play().map_err(|e| no_speaker(&e))?;
    let io = Io {
        mic: mic_rx,
        speaker: Box::new(play),
    };
    Ok((io, (input, output)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{Receiver, channel};

    /// An engine fed a tone (or silence) instead of a microphone, on loopback, without STUN.
    fn engine(offer: Option<String>, tone: bool) -> (Engine, Receiver<Event>, Receiver<Vec<i16>>) {
        let (events, got) = channel();
        let (played, heard) = channel();
        let open = move || {
            let (tx, mic) = mpsc::channel(16);
            std::thread::spawn(move || {
                let mut t = 0u32;
                loop {
                    // 10 ms of 440 Hz
                    let chunk = (0..480)
                        .map(|_| {
                            t += 1;
                            let v = (t as f32 * 440.0 * std::f32::consts::TAU / RATE as f32).sin();
                            if tone { (v * 12_000.0) as i16 } else { 0 }
                        })
                        .collect();
                    if tx.blocking_send(chunk).is_err() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
            });
            let speaker = Box::new(move |pcm: &[i16]| {
                let _ = played.send(pcm.to_vec());
            });
            Ok((Io { mic, speaker }, ()))
        };
        let engine = Engine::spawn(offer, "127.0.0.1:0", vec![], open, move |e| {
            let _ = events.send(e);
        });
        (engine, got, heard)
    }

    fn next(events: &Receiver<Event>) -> Event {
        events
            .recv_timeout(Duration::from_secs(20))
            .expect("no event from the engine")
    }

    #[test]
    fn two_engines_hear_each_other_and_mute_silences() {
        let (a, a_events, _a_heard) = engine(None, true);
        let Event::Offer(offer) = next(&a_events) else {
            panic!("no offer");
        };
        assert!(
            offer.contains("a=candidate"),
            "the offer carries its candidates"
        );
        let (_b, b_events, b_heard) = engine(Some(offer), false);
        let Event::Answer(answer) = next(&b_events) else {
            panic!("no answer");
        };
        a.accept(answer);
        assert_eq!(next(&a_events), Event::Connected);
        assert_eq!(next(&b_events), Event::Connected);

        let loudness = |samples: usize| {
            let mut got = Vec::new();
            while got.len() < samples {
                got.extend(
                    b_heard
                        .recv_timeout(Duration::from_secs(20))
                        .expect("no audio"),
                );
            }
            (got.iter().map(|&s| (s as f64).powi(2)).sum::<f64>() / got.len() as f64).sqrt()
        };
        loudness(FRAME * 10); // Opus' start-up
        assert!(loudness(FRAME * 25) > 4000.0, "the tone arrives");

        a.set_muted(true);
        loudness(FRAME * 25); // what was on its way
        assert!(loudness(FRAME * 25) < 100.0, "muted is silent");

        drop(a); // hanging up ends the thread and its events
        assert!(a_events.recv_timeout(Duration::from_secs(5)).is_err());
    }

    #[test]
    fn a_video_offer_is_answered_with_audio_only() {
        let (events, got) = channel();
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let offer = runtime.block_on(async {
            let (gathered, _) = watch::channel(false);
            let (tx, _rx) = mpsc::unbounded_channel();
            let mut media = MediaEngine::default();
            media.register_default_codecs().unwrap();
            let pc = PeerConnectionBuilder::new()
                .with_media_engine(media)
                .with_handler(Arc::new(Handler {
                    gathered,
                    events: tx,
                }))
                .with_udp_addrs(vec!["127.0.0.1:0".to_string()])
                .build()
                .await
                .unwrap();
            for kind in [RtpCodecKind::Audio, RtpCodecKind::Video] {
                pc.add_transceiver_from_kind(kind, None).await.unwrap();
            }
            pc.create_offer(None).await.unwrap().sdp
        });
        assert!(offer.contains("m=video 9"), "{offer}");
        let open = || {
            let (_tx, mic) = mpsc::channel(1);
            let speaker = Box::new(|_: &[i16]| {});
            Ok((Io { mic, speaker }, ()))
        };
        let _engine = Engine::spawn(Some(offer), "127.0.0.1:0", vec![], open, move |e| {
            let _ = events.send(e);
        });
        let Event::Answer(answer) = next(&got) else {
            panic!("no answer");
        };
        assert!(answer.contains("m=audio 9"), "{answer}");
        assert!(answer.contains("m=video 0"), "{answer}");
    }

    #[test]
    fn a_device_that_cannot_open_is_an_error() {
        let (events, got) = channel();
        let _engine = Engine::spawn(
            None,
            "127.0.0.1:0",
            vec![],
            || Err::<(Io, ()), _>("No microphone was found".into()),
            move |e| {
                let _ = events.send(e);
            },
        );
        assert_eq!(next(&got), Event::Error("No microphone was found".into()));
    }

    #[test]
    fn resampling_in_pieces_keeps_the_rate() {
        let mut down = Resampler::new(RATE, 44_100);
        let total: usize = (0..100).map(|_| down.run(&[0.5; 480]).len()).sum();
        assert!((44_090..=44_110).contains(&total), "{total}");
        let mut same = Resampler::new(RATE, RATE);
        assert_eq!(same.run(&[0.1, 0.2]), [0.1]);
        assert_eq!(same.run(&[0.3]), [0.2]);
    }
}
