//! The libp2p call backend's sidecar (TASK-084): `rtc-node` (free-network/libp2p-rtc, MIT), which the call window drives
//! over its WebSocket. Ported from spore's `rtc_node.rs`: downloaded on first use from the rolling `nightly` release and
//! checked against the sha256 GitHub lists for it (integrity only, not a pin: maintainer's choice), run on a free
//! loopback port behind a random token, and killed with the app.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use serde_json::Value;
use sha2::{Digest, Sha256};

const RELEASE_API: &str =
    "https://api.github.com/repos/free-network/libp2p-rtc/releases/tags/nightly";
const DOWNLOAD_PREFIX: &str = "https://github.com/free-network/libp2p-rtc/releases/download/";
/// Offered on x86-64 Windows only (`call::backends`).
const ASSET: &str = "rtc-node-windows-x86_64.exe";
/// The build is about 43 MB; anything far larger is refused.
const MAX_BINARY: u64 = 128 * 1024 * 1024;
const STARTUP_TIMEOUT: Duration = Duration::from_secs(30);

/// A running `rtc-node`. Dropping it kills the process; if the app dies first, the job object does.
pub struct Node {
    child: Child,
    /// The node's WebSocket, token included: for the call window only.
    pub url: String,
    #[cfg(windows)]
    _job: std::os::windows::io::OwnedHandle,
}

impl Drop for Node {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// A job that kills `child` when its last handle closes, which the OS does for us however the app ends.
#[cfg(windows)]
fn job_holding(child: &Child) -> std::io::Result<std::os::windows::io::OwnedHandle> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
        SetInformationJobObject,
    };
    // SAFETY: the handle is new and ours (OwnedHandle closes it), `info` is a plain C struct of the size passed, and
    // `child`'s handle is open while we borrow it.
    unsafe {
        let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if raw.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(raw);
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let set = SetInformationJobObject(
            raw,
            JobObjectExtendedLimitInformation,
            (&raw const info).cast(),
            size_of_val(&info) as u32,
        );
        if set == 0 || AssignProcessToJobObject(raw, child.as_raw_handle()) == 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(job)
    }
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(60))
        // GitHub's API refuses requests without a User-Agent.
        .user_agent("radica")
        .build()
}

/// The download URL and hex sha256 of our build, from GitHub's description of the release.
fn parse_release(release: &Value) -> Result<(String, String), String> {
    let asset = release["assets"]
        .as_array()
        .and_then(|a| a.iter().find(|a| a["name"] == ASSET))
        .ok_or_else(|| format!("the nightly release has no {ASSET}"))?;
    let sha256 = asset["digest"]
        .as_str()
        .and_then(|d| d.strip_prefix("sha256:"))
        .filter(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(|| format!("the nightly release lists no sha256 for {ASSET}"))?;
    let url = asset["browser_download_url"]
        .as_str()
        .filter(|u| u.starts_with(DOWNLOAD_PREFIX))
        .ok_or("the nightly release points outside its repository")?;
    Ok((url.to_owned(), sha256.to_ascii_lowercase()))
}

fn latest() -> Result<(String, String), String> {
    let response = agent()
        .get(RELEASE_API)
        .timeout(Duration::from_secs(15))
        .call()
        .map_err(|e| e.to_string())?;
    let release = serde_json::from_reader(response.into_reader().take(1024 * 1024))
        .map_err(|e| e.to_string())?;
    parse_release(&release)
}

fn download(url: &str, progress: &mut dyn FnMut(u64, Option<u64>)) -> Result<Vec<u8>, String> {
    let response = agent().get(url).call().map_err(|e| e.to_string())?;
    let total = response
        .header("content-length")
        .and_then(|v| v.parse::<u64>().ok());
    let mut reader = response.into_reader().take(MAX_BINARY + 1);
    let mut bytes = Vec::new();
    let mut chunk = vec![0; 256 * 1024];
    let mut told = Instant::now();
    loop {
        let n = reader.read(&mut chunk).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        bytes.extend_from_slice(&chunk[..n]);
        if told.elapsed() > Duration::from_millis(250) {
            told = Instant::now();
            progress(bytes.len() as u64, total);
        }
    }
    if bytes.len() as u64 > MAX_BINARY {
        return Err("the download is far larger than rtc-node".into());
    }
    Ok(bytes)
}

/// Put `bytes` at `dest` only if they are the build the release lists: written aside, then renamed into place.
fn install(dest: &Path, bytes: &[u8], sha256: &str) -> Result<(), String> {
    let got = hex::encode(Sha256::digest(bytes));
    if got != sha256 {
        return Err(format!(
            "the downloaded rtc-node has sha256 {got}, but the release lists {sha256}"
        ));
    }
    let dir = dest.parent().ok_or("bad rtc-node path")?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    tmp.write_all(bytes).map_err(|e| e.to_string())?;
    tmp.as_file().sync_all().map_err(|e| e.to_string())?;
    // closed before the rename: Windows will not run a file still open for writing
    tmp.into_temp_path()
        .persist(dest)
        .map_err(|e| e.to_string())
}

/// The binary to run: the latest nightly, downloaded when it differs. With GitHub out of reach (offline, rate limit)
/// the one already installed, which was checked when it was.
fn ensure_binary(
    dir: &Path,
    progress: &mut dyn FnMut(u64, Option<u64>),
) -> Result<PathBuf, String> {
    let bin = dir.join(ASSET);
    match latest() {
        Ok((url, sha256)) => {
            let current = std::fs::read(&bin).map(|b| hex::encode(Sha256::digest(b)));
            if current.ok().as_deref() != Some(sha256.as_str()) {
                install(&bin, &download(&url, progress)?, &sha256)?;
            }
        }
        Err(e) if bin.exists() => {
            eprintln!(
                "Radica: could not check for an rtc-node update ({e}); using the one we have"
            );
        }
        Err(e) => return Err(format!("downloading rtc-node failed: {e}")),
    }
    Ok(bin)
}

fn node_args(state_dir: &Path, origin: &str, listen: SocketAddr, token: &str) -> Vec<String> {
    vec![
        "--state-dir".into(),
        state_dir.display().to_string(),
        "--allow-origin".into(),
        origin.trim_end_matches('/').into(),
        "--ws-listen".into(),
        listen.to_string(),
        "--token".into(),
        token.into(),
        // Only Radica's sha256-checked download may change the binary, and no crash report may leak the user's IP.
        "--auto-update".into(),
        "false".into(),
        "--crash-reports".into(),
        "false".into(),
    ]
}

fn random_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(hex::encode(bytes))
}

/// Download `rtc-node` if needed and start it, accepting only the page of `origin`. Blocking: run it off the event
/// loop. `progress` hears the bytes of a download.
pub fn start(
    bin_dir: &Path,
    state_dir: &Path,
    origin: &str,
    progress: &mut dyn FnMut(u64, Option<u64>),
) -> Result<Node, String> {
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return Err("libp2p calls need x86-64 Windows".into());
    }
    let bin = ensure_binary(bin_dir, progress)?;
    std::fs::create_dir_all(state_dir).map_err(|e| e.to_string())?;
    // a free port: the OS picks one, we release it and hand it to the node
    let listen = TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map_err(|e| e.to_string())?;
    let token = random_token()?;
    let log_path = state_dir.join("rtc-node.log");
    let log = std::fs::File::create(&log_path).map_err(|e| e.to_string())?;
    let mut command = Command::new(&bin);
    command
        .args(node_args(state_dir, origin, listen, &token))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(log);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("starting rtc-node failed: {e}"))?;
    #[cfg(windows)]
    let job = match job_holding(&child) {
        Ok(job) => job,
        Err(e) => {
            let _ = child.kill();
            return Err(format!("could not tie rtc-node to the app: {e}"));
        }
    };
    let mut node = Node {
        child,
        url: format!("ws://{listen}/v1?token={token}"),
        #[cfg(windows)]
        _job: job,
    };
    // ready once the WebSocket port accepts connections
    let deadline = Instant::now() + STARTUP_TIMEOUT;
    loop {
        if let Some(status) = node.child.try_wait().map_err(|e| e.to_string())? {
            return Err(format!(
                "rtc-node exited ({status}), see {}",
                log_path.display()
            ));
        }
        if TcpStream::connect_timeout(&listen, Duration::from_millis(200)).is_ok() {
            return Ok(node);
        }
        if Instant::now() > deadline {
            return Err(format!("rtc-node did not open {listen} in time"));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn release(digest: &str, url: &str) -> Value {
        json!({ "assets": [{ "name": ASSET, "digest": digest, "browser_download_url": url }] })
    }

    #[test]
    fn the_release_must_list_a_digest_and_stay_in_its_repository() {
        let url = format!("{DOWNLOAD_PREFIX}nightly/{ASSET}");
        let digest = format!("sha256:{}", "A".repeat(64));
        assert_eq!(
            parse_release(&release(&digest, &url)),
            Ok((url.clone(), "a".repeat(64)))
        );
        assert!(parse_release(&release("md5:ab", &url)).is_err());
        assert!(parse_release(&release("sha256:ab", &url)).is_err());
        assert!(parse_release(&release(&digest, "https://evil.example/rtc-node")).is_err());
        assert!(parse_release(&json!({ "assets": [] })).is_err());
    }

    #[test]
    fn only_the_listed_bytes_are_installed() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("sub").join(ASSET);
        let sha256 = hex::encode(Sha256::digest(b"node"));
        assert!(install(&dest, b"other", &sha256).is_err());
        assert!(!dest.exists());
        install(&dest, b"node", &sha256).unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"node");
        assert_eq!(
            std::fs::read_dir(dest.parent().unwrap()).unwrap().count(),
            1
        );
    }

    #[test]
    fn the_node_listens_on_loopback_behind_a_token_for_the_call_page_only() {
        let args = node_args(
            Path::new("state"),
            "https://radica.localhost/",
            "127.0.0.1:5000".parse().unwrap(),
            "secret",
        );
        assert_eq!(
            args,
            [
                "--state-dir",
                "state",
                "--allow-origin",
                "https://radica.localhost",
                "--ws-listen",
                "127.0.0.1:5000",
                "--token",
                "secret",
                "--auto-update",
                "false",
                "--crash-reports",
                "false"
            ]
        );
        let token = random_token().unwrap();
        assert_eq!(token.len(), 64);
        assert_ne!(token, random_token().unwrap());
    }

    /// No orphan: closing the job (what the OS does when the app dies) ends the child.
    #[cfg(windows)]
    #[test]
    fn closing_the_job_ends_the_child() {
        let mut child = Command::new("ping")
            .args(["-n", "60", "127.0.0.1"])
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let job = job_holding(&child).unwrap();
        assert!(child.try_wait().unwrap().is_none());
        drop(job);
        let deadline = Instant::now() + Duration::from_secs(5);
        while child.try_wait().unwrap().is_none() {
            assert!(Instant::now() < deadline, "the child outlived its job");
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}
