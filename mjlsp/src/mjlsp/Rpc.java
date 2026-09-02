package mjlsp;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * JSON-RPC 2.0 over stdio with LSP-style {@code Content-Length} framing.
 *
 * The framing is LSP's only because the client side is vscode-jsonrpc, which
 * already speaks it - that buys bidirectional notifications and request
 * cancellation for free. Nothing else about LSP is present here: no documents,
 * no URIs, no ranges. See PROTOCOL.md.
 */
final class Rpc {

    // JSON-RPC 2.0 error codes.
    static final int PARSE_ERROR = -32700;
    static final int INVALID_REQUEST = -32600;
    static final int METHOD_NOT_FOUND = -32601;
    static final int INVALID_PARAMS = -32602;
    static final int INTERNAL_ERROR = -32603;
    /** LSP's "the request failed for a reason the client should surface". */
    static final int REQUEST_FAILED = -32803;

    private Rpc() {
    }

    /** One decoded incoming message. A notification has a null {@link #id}. */
    static final class Incoming {
        final Object id;
        final String method;
        final Map<String, Object> params;

        Incoming(Object id, String method, Map<String, Object> params) {
            this.id = id;
            this.method = method;
            this.params = params;
        }

        boolean isNotification() {
            return id == null;
        }
    }

    static Incoming decode(String body) {
        Object parsed = Json.parse(body);
        if (!(parsed instanceof Map)) {
            throw new Json.JsonException("a JSON-RPC message must be an object");
        }
        Map<String, Object> map = Json.asMap(parsed);
        String method = Json.asString(map.get("method"));
        if (method == null) {
            // A response to something we sent. The adapter issues no requests
            // of its own yet, so there is nothing to correlate this with.
            return null;
        }
        return new Incoming(map.get("id"), method, Json.asMap(map.get("params")));
    }

    static String result(Object id, Object result) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("jsonrpc", "2.0");
        envelope.put("id", id);
        envelope.put("result", result);
        return Json.write(envelope);
    }

    static String error(Object id, int code, String message, Object data) {
        Map<String, Object> error = new LinkedHashMap<>();
        error.put("code", code);
        error.put("message", message);
        if (data != null) {
            error.put("data", data);
        }
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("jsonrpc", "2.0");
        envelope.put("id", id);
        envelope.put("error", error);
        return Json.write(envelope);
    }

    static String notification(String method, Object params) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("jsonrpc", "2.0");
        envelope.put("method", method);
        envelope.put("params", params);
        return Json.write(envelope);
    }

    /**
     * Reads and writes framed messages on a byte stream.
     *
     * {@link #send} is synchronised because notifications will be emitted from
     * a worker thread once analysis runs off the read loop - provisioned now
     * rather than retrofitted.
     */
    static final class Channel {
        private final InputStream in;
        private final OutputStream out;

        Channel(InputStream in, OutputStream out) {
            this.in = in;
            this.out = out;
        }

        /** The next message body, or null at end of input. */
        String receive() throws IOException {
            int contentLength = -1;
            while (true) {
                String header = readLine();
                if (header == null) {
                    return null; // EOF between messages
                }
                if (header.isEmpty()) {
                    break; // end of headers
                }
                int colon = header.indexOf(':');
                if (colon < 0) {
                    continue; // not ours to interpret
                }
                String name = header.substring(0, colon).trim();
                String value = header.substring(colon + 1).trim();
                if (name.equalsIgnoreCase("Content-Length")) {
                    try {
                        contentLength = Integer.parseInt(value);
                    } catch (NumberFormatException e) {
                        throw new IOException("bad Content-Length: " + value);
                    }
                }
            }
            if (contentLength < 0) {
                throw new IOException("a message arrived with no Content-Length header");
            }
            byte[] body = in.readNBytes(contentLength);
            if (body.length != contentLength) {
                return null; // truncated: treat as EOF rather than guessing
            }
            return new String(body, StandardCharsets.UTF_8);
        }

        synchronized void send(String body) throws IOException {
            byte[] payload = body.getBytes(StandardCharsets.UTF_8);
            // Content-Length counts bytes, not characters.
            out.write(("Content-Length: " + payload.length + "\r\n\r\n")
                    .getBytes(StandardCharsets.US_ASCII));
            out.write(payload);
            out.flush();
        }

        /** Reads one header line, tolerating a bare LF. Null at EOF. */
        private String readLine() throws IOException {
            ByteArrayOutputStream line = new ByteArrayOutputStream();
            while (true) {
                int b = in.read();
                if (b == -1) {
                    return line.size() == 0 ? null : line.toString(StandardCharsets.US_ASCII);
                }
                if (b == '\n') {
                    return line.toString(StandardCharsets.US_ASCII);
                }
                if (b != '\r') {
                    line.write(b);
                }
            }
        }
    }
}
