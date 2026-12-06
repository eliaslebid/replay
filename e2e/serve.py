"""The e2e suite's static server: python3 -m http.server with a deeper listen queue.

http.server listens with a queue of 5. When every Playwright worker opens the app at
once (about thirty files each), the connections beyond it are dropped and retried after
1, 3, 7 s..., and a script can time out altogether (net::ERR_CONNECTION_TIMED_OUT), so a
test fails before the app has booted. Files are served exactly as `python3 -m http.server`
serves them; only the queue is deeper and the per-request log is off.

Usage: python3 e2e/serve.py PORT   (from the repository root)
"""

import contextlib
import http.server
import socket
import sys


class Server(http.server.ThreadingHTTPServer):
    address_family = socket.AF_INET6
    request_queue_size = 256
    daemon_threads = True

    def server_bind(self):
        # Both IPv6 and IPv4 on one socket, as http.server's own dual-stack server does.
        with contextlib.suppress(Exception):
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        super().server_bind()


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 4173
    with Server(("::", port), Handler) as httpd:
        httpd.serve_forever()
