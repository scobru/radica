package org.freenet.radica;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Calls (TASK-087): the relay between the page, which signals and moderates, and the call window (`call.html`), which
 * captures and plays. `apps/desktop/src/call.rs`, webview backend only: this holds the one call and says what to do,
 * MainActivity does it. Every message is JSON with `v: 1`. No android.* imports, so it runs in a JVM unit test.
 */
final class CallRelay {
    /** The largest message either side may send (an offer, or one video frame). */
    static final int MAX_MESSAGE_BYTES = 256 * 1024;

    enum Kind { OPEN, CLOSE, TO_WINDOW, TO_PAGE }

    static final class Action {
        final Kind kind;
        /** What TO_WINDOW and TO_PAGE send; null otherwise. */
        final JSONObject msg;

        private Action(Kind kind, JSONObject msg) {
            this.kind = kind;
            this.msg = msg;
        }
    }

    /** The current call; null when there is none. */
    private String id;
    /** Its `open` message, until the window is ready for it. */
    private JSONObject open;

    List<Action> fromPage(String text, boolean hasCallPage) {
        JSONObject msg = parse(text);
        if (msg == null) return none();
        switch (msg.optString("op")) {
            case "open": {
                Object call = msg.opt("call");
                if (!(call instanceof String)) return none();
                if (!hasCallPage || !"webview".equals(msg.opt("backend"))) {
                    return one(Kind.TO_PAGE, error((String) call, "unsupported", "This app cannot make this call"));
                }
                if (id != null) return one(Kind.TO_PAGE, error((String) call, "busy", "A call window is already open"));
                msg.remove("node"); // only ever a host's to set (desktop's libp2p sidecar)
                id = (String) call;
                open = msg;
                return one(Kind.OPEN, null);
            }
            case "answer":
            case "verdict":
                return isCurrent(msg) ? one(Kind.TO_WINDOW, msg) : none();
            case "end":
                if (!isCurrent(msg)) return none();
                clear();
                return one(Kind.CLOSE, null);
            case "reset":
                if (id == null) return none();
                clear();
                return one(Kind.CLOSE, null);
            default:
                return none();
        }
    }

    List<Action> fromWindow(String text) {
        JSONObject msg = parse(text);
        if (msg == null) return none();
        switch (msg.optString("ev")) {
            case "ready": {
                JSONObject held = open;
                open = null;
                return held == null ? none() : one(Kind.TO_WINDOW, held);
            }
            case "offer":
            case "answer":
            case "connected":
            case "frame":
            case "report":
            case "hide":
            case "error":
            case "decline":
            case "hangup":
                return isCurrent(msg) ? one(Kind.TO_PAGE, msg) : none();
            default:
                return none();
        }
    }

    /** The user closed the call window (Back): it goes, and the page hangs up. */
    List<Action> closedByUser() {
        List<Action> actions = new ArrayList<>();
        actions.add(new Action(Kind.CLOSE, null));
        if (id != null) actions.add(new Action(Kind.TO_PAGE, event("closed", id)));
        clear();
        return actions;
    }

    /** The window could not be made: the call is dropped. Returns what the page has to hear, or null. */
    JSONObject openFailed(String why) {
        if (id == null) return null;
        JSONObject told = error(id, "window", why);
        clear();
        return told;
    }

    private void clear() {
        id = null;
        open = null;
    }

    private boolean isCurrent(JSONObject msg) {
        return id != null && id.equals(msg.opt("call"));
    }

    private static List<Action> none() {
        return Collections.emptyList();
    }

    private static List<Action> one(Kind kind, JSONObject msg) {
        return Collections.singletonList(new Action(kind, msg));
    }

    private static JSONObject parse(String text) {
        if (text == null || text.length() > MAX_MESSAGE_BYTES
                || text.getBytes(StandardCharsets.UTF_8).length > MAX_MESSAGE_BYTES) {
            return null;
        }
        try {
            JSONObject msg = new JSONObject(text);
            return Integer.valueOf(1).equals(msg.opt("v")) ? msg : null;
        } catch (JSONException | StackOverflowError e) { // Android's parser recurses once per nesting level
            return null;
        }
    }

    private static JSONObject event(String ev, String call) {
        try {
            return new JSONObject().put("v", 1).put("ev", ev).put("call", call);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private static JSONObject error(String call, String code, String message) {
        try {
            return event("error", call).put("code", code).put("message", message);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }
}
