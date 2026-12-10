package org.freenet.radica;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.freenet.radica.CallRelay.Action;
import org.freenet.radica.CallRelay.Kind;
import org.json.JSONObject;
import org.junit.Test;

/** `CallRelay`, mirroring the tests of `apps/desktop/src/call.rs` (webview backend). */
public class CallRelayTest {
    private static final String OPEN = "{'v':1,'op':'open','call':'aa','backend':'webview','node':'ws://evil'}";

    /** Messages are written with single quotes to stay readable. */
    private static String j(String s) {
        return s.replace('\'', '"');
    }

    private static List<Action> page(CallRelay relay, String text) {
        return relay.fromPage(j(text), true);
    }

    private static List<Action> window(CallRelay relay, String text) {
        return relay.fromWindow(j(text));
    }

    private static CallRelay opened() {
        CallRelay relay = new CallRelay();
        assertEquals(List.of(Kind.OPEN), kinds(page(relay, OPEN)));
        return relay;
    }

    private static List<Kind> kinds(List<Action> actions) {
        List<Kind> kinds = new ArrayList<>();
        for (Action a : actions) kinds.add(a.kind);
        return kinds;
    }

    /** The message of the only action, which must be of `kind`. */
    private static JSONObject only(Kind kind, List<Action> actions) {
        assertEquals(List.of(kind), kinds(actions));
        return actions.get(0).msg;
    }

    private static void assertDropped(List<Action> actions) {
        assertEquals(List.of(), kinds(actions));
    }

    @Test
    public void openIsHeldUntilReadyAndCarriesNoNode() {
        CallRelay relay = opened();
        JSONObject held = only(Kind.TO_WINDOW, window(relay, "{'v':1,'ev':'ready'}"));
        assertEquals("open", held.opt("op"));
        assertEquals("aa", held.opt("call"));
        assertTrue(!held.has("node"));
        assertDropped(window(relay, "{'v':1,'ev':'ready'}"));
        assertDropped(window(new CallRelay(), "{'v':1,'ev':'ready'}"));
    }

    @Test
    public void aSecondCallIsBusyAndTheFirstStays() {
        CallRelay relay = opened();
        JSONObject reply = only(Kind.TO_PAGE, page(relay, "{'v':1,'op':'open','call':'bb','backend':'webview'}"));
        assertEquals("busy", reply.opt("code"));
        assertEquals("bb", reply.opt("call"));
        assertEquals("error", reply.opt("ev"));
        assertEquals("aa", only(Kind.TO_WINDOW, window(relay, "{'v':1,'ev':'ready'}")).opt("call"));
    }

    @Test
    public void anotherBackendOrNoCallPageIsUnsupported() {
        for (String backend : new String[] {"'rust'", "'libp2p'", "1", "null"}) {
            String open = "{'v':1,'op':'open','call':'aa','backend':" + backend + "}";
            assertEquals(backend, "unsupported", only(Kind.TO_PAGE, page(new CallRelay(), open)).opt("code"));
        }
        CallRelay relay = new CallRelay();
        assertEquals("unsupported", only(Kind.TO_PAGE, relay.fromPage(j(OPEN), false)).opt("code"));
        assertEquals(List.of(Kind.OPEN), kinds(page(relay, OPEN))); // the refused one holds nothing
        assertDropped(page(new CallRelay(), "{'v':1,'op':'open','backend':'webview'}"));
        assertDropped(page(new CallRelay(), "{'v':1,'op':'open','call':7,'backend':'webview'}"));
    }

    @Test
    public void onlyTheCurrentCallGetsThrough() {
        CallRelay relay = opened();
        for (String stale : new String[] {
                "{'v':1,'op':'end','call':'bb'}",
                "{'v':1,'op':'answer','call':'bb'}",
                "{'v':1,'op':'verdict','call':'bb','blocked':false}",
                "{'v':1,'op':'end'}"}) {
            assertDropped(page(relay, stale));
        }
        assertDropped(window(relay, "{'v':1,'ev':'offer','call':'bb'}"));
        for (String hostOnly : new String[] {"closed", "accept", "mute"}) {
            assertDropped(window(relay, "{'v':1,'ev':'" + hostOnly + "','call':'aa'}"));
        }
        for (String ev : new String[] {
                "offer", "answer", "connected", "frame", "report", "hide", "error", "decline", "hangup"}) {
            JSONObject told = only(Kind.TO_PAGE, window(relay, "{'v':1,'ev':'" + ev + "','call':'aa','sdp':'x'}"));
            assertEquals(ev, told.opt("ev"));
            assertEquals("x", told.opt("sdp"));
        }
        only(Kind.TO_WINDOW, page(relay, "{'v':1,'op':'answer','call':'aa'}"));
        only(Kind.TO_WINDOW, page(relay, "{'v':1,'op':'verdict','call':'aa','blocked':true}"));
        assertEquals(List.of(Kind.CLOSE), kinds(page(relay, "{'v':1,'op':'end','call':'aa'}")));
        assertDropped(window(relay, "{'v':1,'ev':'offer','call':'aa'}"));
        assertDropped(page(relay, "{'v':1,'op':'reset'}"));
    }

    @Test
    public void aMessageWithoutTheNumberOneAsVersionIsDropped() {
        for (String version : new String[] {"", "'v':'1',", "'v':2,", "'v':true,", "'v':null,"}) {
            assertDropped(page(new CallRelay(), "{" + version + "'op':'open','call':'aa','backend':'webview'}"));
            assertDropped(window(opened(), "{" + version + "'ev':'offer','call':'aa'}"));
        }
    }

    @Test
    public void garbageIsDropped() {
        for (String text : new String[] {"", "not json", "[1]", "null", "{"}) {
            assertDropped(opened().fromPage(text, true));
            assertDropped(opened().fromWindow(text));
        }
        assertDropped(opened().fromPage(null, true));
        assertDropped(opened().fromWindow(null));
        String deep = "[".repeat(100_000) + "]".repeat(100_000);
        assertDropped(page(opened(), "{'v':1,'op':'reset','x':" + deep + "}"));
    }

    @Test
    public void oversizedMessagesAreDroppedByUtf8Bytes() {
        String ascii = "{'v':1,'op':'reset','x':'" + "a".repeat(CallRelay.MAX_MESSAGE_BYTES) + "'}";
        assertDropped(page(opened(), ascii));
        // under the limit in chars, over it in bytes
        String wide = "{'v':1,'op':'reset','x':'" + "€".repeat(CallRelay.MAX_MESSAGE_BYTES / 2) + "'}";
        assertTrue(wide.length() < CallRelay.MAX_MESSAGE_BYTES);
        assertDropped(page(opened(), wide));

        String head = j("{'v':1,'op':'reset','x':'");
        String tail = j("'}");
        String exact = head + "a".repeat(CallRelay.MAX_MESSAGE_BYTES - head.length() - tail.length()) + tail;
        assertEquals(List.of(Kind.CLOSE), kinds(opened().fromPage(exact, true)));
    }

    @Test
    public void closingTheWindowTellsThePageOnce() {
        CallRelay relay = opened();
        List<Action> actions = relay.closedByUser();
        assertEquals(List.of(Kind.CLOSE, Kind.TO_PAGE), kinds(actions));
        assertEquals("closed", actions.get(1).msg.opt("ev"));
        assertEquals("aa", actions.get(1).msg.opt("call"));
        assertEquals(1, actions.get(1).msg.opt("v"));
        assertEquals(List.of(Kind.CLOSE), kinds(relay.closedByUser()));
        assertEquals(List.of(Kind.OPEN), kinds(page(relay, OPEN)));
    }

    @Test
    public void resetClosesTheCallAndForgetsTheHeldOpen() {
        CallRelay relay = opened();
        assertEquals(List.of(Kind.CLOSE), kinds(page(relay, "{'v':1,'op':'reset'}")));
        assertDropped(window(relay, "{'v':1,'ev':'ready'}"));
        assertEquals(List.of(Kind.OPEN), kinds(page(relay, OPEN)));
    }

    @Test
    public void aWindowThatCannotOpenDropsTheCall() {
        CallRelay relay = opened();
        JSONObject told = relay.openFailed("no window");
        assertEquals("window", told.opt("code"));
        assertEquals("aa", told.opt("call"));
        assertEquals("no window", told.opt("message"));
        assertNull(relay.openFailed("again"));
        assertDropped(window(relay, "{'v':1,'ev':'ready'}"));
        assertEquals(List.of(Kind.OPEN), kinds(page(relay, OPEN))); // not "busy"
    }
}
