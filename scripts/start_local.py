#!/usr/bin/env python3
import argparse
import http.client
import http.server
import json
import os
import re
import selectors
import shutil
import signal
import socket
import ssl
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


PROJECT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_BASE_URL = "http://127.0.0.1:1235/v1"
LOOPBACK_HOSTS = {"127.0.0.1", "localhost"}
DEFAULT_WEB_PORT = 47832
DEFAULT_HTTPS_PORT = 3444


class LauncherError(RuntimeError):
    pass


def read_project_env():
    values = {}
    env_file = PROJECT_DIR / ".env.local"
    if not env_file.is_file():
        return values

    for line in env_file.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        values[key.strip()] = value
    return values


def get_lan_ipv4_addresses():
    ips = []
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("8.8.8.8", 80))
        primary = sock.getsockname()[0]
        sock.close()
        if primary and not primary.startswith("127.") and not primary.startswith("169.254."):
            ips.append(primary)
    except OSError:
        pass

    # Parse local interfaces via ifconfig so offline Wi-Fi/hotspots still work
    ifconfig = shutil.which("ifconfig")
    if ifconfig:
        try:
            proc = subprocess.run([ifconfig], capture_output=True, text=True, timeout=3, check=False)
            if proc.returncode == 0:
                iface_ips = []
                current_iface = ""
                for line in proc.stdout.splitlines():
                    iface_match = re.match(r"^([A-Za-z0-9_.-]+):", line)
                    if iface_match:
                        current_iface = iface_match.group(1)
                        continue
                    inet_match = re.search(r"\binet\s+(\d+\.\d+\.\d+\.\d+)\b", line)
                    if inet_match:
                        ip = inet_match.group(1)
                        if not ip.startswith("127.") and not ip.startswith("169.254."):
                            rank = 0 if current_iface == "en0" else 1 if current_iface.startswith("en") else 2
                            iface_ips.append((rank, ip))
                iface_ips.sort(key=lambda item: item[0])
                for _, ip in iface_ips:
                    if ip not in ips:
                        ips.append(ip)
        except (OSError, subprocess.SubprocessError):
            pass

    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127.") and not ip.startswith("169.254.") and ip not in ips:
                ips.append(ip)
    except OSError:
        pass
    return ips


def ensure_lan_tls_cert(lan_ips):
    data_dir = Path(os.environ.get("LITERT_DATA_DIR", PROJECT_DIR / ".data")).expanduser()
    certs_dir = data_dir / "certs"
    certs_dir.mkdir(parents=True, exist_ok=True)
    cert_file = certs_dir / "lan-cert.pem"
    key_file = certs_dir / "lan-key.pem"
    san_stamp = certs_dir / "lan-sans.txt"

    san_entries = ["DNS:localhost", "IP:127.0.0.1"]
    hostname = socket.gethostname()
    if hostname:
        san_entries.append(f"DNS:{hostname}")
        if not hostname.endswith(".local"):
            san_entries.append(f"DNS:{hostname}.local")
    for ip in lan_ips:
        san_entries.append(f"IP:{ip}")
    san_value = ",".join(dict.fromkeys(san_entries))
    stamp_value = f"v2:{san_value}"

    if (
        cert_file.is_file()
        and key_file.is_file()
        and san_stamp.is_file()
        and san_stamp.read_text(encoding="utf-8").strip() == stamp_value
    ):
        return cert_file, key_file

    openssl = shutil.which("openssl")
    if not openssl:
        raise LauncherError("OpenSSL tidak tersedia; HTTPS wajib untuk berbagi LAN.")

    cmd = [
        openssl,
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-sha256",
        "-days",
        "365",
        "-nodes",
        "-keyout",
        str(key_file),
        "-out",
        str(cert_file),
        "-subj",
        "/CN=LiteRT Studio Local LAN",
        "-addext",
        "basicConstraints=critical,CA:FALSE",
        "-addext",
        "keyUsage=critical,digitalSignature,keyEncipherment",
        "-addext",
        "extendedKeyUsage=serverAuth",
        "-addext",
        f"subjectAltName={san_value}",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout).strip()
        raise LauncherError(f"Gagal membuat sertifikat HTTPS LAN: {detail or 'OpenSSL gagal.'}")

    san_stamp.write_text(stamp_value, encoding="utf-8")
    return cert_file, key_file


class ThreadingHTTPSServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 64

    def __init__(self, server_address, request_handler_class, ssl_context):
        self.ssl_context = ssl_context
        super().__init__(server_address, request_handler_class)

    def get_request(self):
        request, client_address = super().get_request()
        return (
            self.ssl_context.wrap_socket(
                request,
                server_side=True,
                do_handshake_on_connect=False,
            ),
            client_address,
        )

    def process_request_thread(self, request, client_address):
        try:
            request.settimeout(10)
            request.do_handshake()
            request.settimeout(60)
        except (OSError, ssl.SSLError):
            self.shutdown_request(request)
            return
        super().process_request_thread(request, client_address)


class StreamingLanProxyHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    upstream_port = DEFAULT_WEB_PORT
    timeout = 60

    def log_message(self, _format, *_args):
        return

    def _build_forward_headers(self, body):
        orig_host = self.headers.get("Host") or ""
        headers = {}
        for k, v in self.headers.items():
            low = k.lower()
            if low in ("host", "connection", "accept-encoding", "content-length", "transfer-encoding", "expect"):
                continue
            headers[k] = v
        headers["Host"] = f"127.0.0.1:{self.upstream_port}"
        headers["Accept-Encoding"] = "identity"
        if orig_host:
            headers["X-Forwarded-Host"] = orig_host
        headers["X-Forwarded-Proto"] = "https"
        prior_xff = self.headers.get("X-Forwarded-For", "").strip()
        client_ip = self.client_address[0]
        headers["X-Forwarded-For"] = f"{prior_xff}, {client_ip}" if prior_xff else client_ip
        headers["X-LiteRT-Lan-Proxy"] = "1"
        if body is not None:
            headers["Content-Length"] = str(len(body))
        return headers, orig_host

    def _read_request_body(self):
        transfer_encoding = (self.headers.get("Transfer-Encoding") or "").lower()
        if "chunked" in transfer_encoding:
            chunks = []
            while True:
                size_line = self.rfile.readline(64 * 1024)
                if not size_line:
                    break
                size_str = size_line.split(b";", 1)[0].strip()
                chunk_size = int(size_str, 16)
                if chunk_size == 0:
                    while True:
                        trailer = self.rfile.readline(64 * 1024)
                        if not trailer or trailer in (b"\r\n", b"\n"):
                            break
                    break
                chunks.append(self.rfile.read(chunk_size))
                self.rfile.read(2)  # trailing CRLF
            return b"".join(chunks)

        raw_len = self.headers.get("Content-Length")
        if raw_len is None or not raw_len.strip():
            return None
        content_length = int(raw_len.strip())
        if content_length < 0:
            raise ValueError("Negative Content-Length")
        return self.rfile.read(content_length) if content_length > 0 else b""

    def _tunnel_websocket(self):
        self.close_connection = True
        upstream = None
        selector = None
        try:
            upstream = socket.create_connection(("127.0.0.1", self.upstream_port), timeout=15)
            upstream.settimeout(None)
            orig_host = self.headers.get("Host") or ""
            req_lines = [f"{self.command} {self.path} {self.request_version}"]
            for k, v in self.headers.items():
                if k.lower() in ("host", "x-forwarded-for", "x-forwarded-proto", "x-forwarded-host", "x-litert-lan-proxy"):
                    continue
                req_lines.append(f"{k}: {v}")
            req_lines.append(f"Host: 127.0.0.1:{self.upstream_port}")
            if orig_host:
                req_lines.append(f"X-Forwarded-Host: {orig_host}")
            req_lines.append("X-Forwarded-Proto: https")
            req_lines.append(f"X-Forwarded-For: {self.client_address[0]}")
            req_lines.append("X-LiteRT-Lan-Proxy: 1")
            raw_req = ("\r\n".join(req_lines) + "\r\n\r\n").encode("latin-1")
            upstream.sendall(raw_req)

            client_sock = self.connection
            client_sock.settimeout(None)
            selector = selectors.DefaultSelector()
            selector.register(client_sock, selectors.EVENT_READ)
            selector.register(upstream, selectors.EVENT_READ)
            while True:
                pending_tls = getattr(client_sock, "pending", lambda: 0)()
                if pending_tls:
                    data = client_sock.recv(65536)
                    if not data:
                        break
                    upstream.sendall(data)
                    continue

                events = selector.select(timeout=120.0)
                if not events:
                    break
                for key, _ in events:
                    sock = key.fileobj
                    data = sock.recv(65536)
                    if not data:
                        return
                    if sock is client_sock:
                        upstream.sendall(data)
                    else:
                        client_sock.sendall(data)
        except (OSError, ssl.SSLError, ValueError):
            pass
        finally:
            if selector is not None:
                try:
                    selector.close()
                except OSError:
                    pass
            if upstream is not None:
                try:
                    upstream.close()
                except OSError:
                    pass

    def _rewrite_location(self, value, orig_host):
        if not orig_host:
            return value
        for prefix in (
            f"http://127.0.0.1:{self.upstream_port}",
            f"http://localhost:{self.upstream_port}",
        ):
            if value.startswith(prefix):
                return f"https://{orig_host}{value[len(prefix):]}"
        return value

    def _proxy(self):
        if (self.headers.get("Upgrade") or "").strip().lower() == "websocket":
            self._tunnel_websocket()
            return

        try:
            body = self._read_request_body()
        except ValueError:
            self.send_error(400, "Invalid Content-Length or chunked body")
            return

        headers, orig_host = self._build_forward_headers(body)
        conn = http.client.HTTPConnection("127.0.0.1", self.upstream_port, timeout=600)
        try:
            conn.request(self.command, self.path, body=body, headers=headers)
            resp = conn.getresponse()
            content_type = (resp.getheader("Content-Type") or "").lower()
            is_streaming = (
                "application/x-ndjson" in content_type
                or "text/event-stream" in content_type
            )
            no_body_status = resp.status in (204, 304) or 100 <= resp.status < 200

            self.send_response(resp.status, resp.reason)

            for k, v in resp.getheaders():
                low = k.lower()
                if low in (
                    "connection",
                    "transfer-encoding",
                    "keep-alive",
                    "content-length",
                    "date",
                    "server",
                ):
                    continue
                if low == "location":
                    v = self._rewrite_location(v, orig_host)
                self.send_header(k, v)

            if no_body_status:
                self.send_header("Connection", "keep-alive")
                self.end_headers()
            elif self.command == "HEAD":
                upstream_len = resp.getheader("Content-Length")
                if upstream_len is not None:
                    self.send_header("Content-Length", upstream_len)
                self.send_header("Connection", "keep-alive")
                self.end_headers()
            elif is_streaming:
                self.close_connection = True
                self.connection.settimeout(600)
                self.send_header("Connection", "close")
                self.end_headers()
                while True:
                    chunk = resp.read1(16 * 1024)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    self.wfile.flush()
            else:
                upstream_len_raw = resp.getheader("Content-Length")
                upstream_len = None
                if upstream_len_raw is not None:
                    try:
                        parsed_len = int(upstream_len_raw.strip())
                        if parsed_len >= 0:
                            upstream_len = parsed_len
                    except ValueError:
                        upstream_len = None

                if upstream_len is not None:
                    self.send_header("Content-Length", str(upstream_len))
                    self.send_header("Connection", "keep-alive")
                    self.end_headers()
                    remaining = upstream_len
                    while remaining > 0:
                        chunk = resp.read(min(64 * 1024, remaining))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        remaining -= len(chunk)
                    if remaining > 0:
                        self.close_connection = True
                    self.wfile.flush()
                else:
                    payload = resp.read()
                    self.send_header("Content-Length", str(len(payload)))
                    self.send_header("Connection", "keep-alive")
                    self.end_headers()
                    if payload:
                        self.wfile.write(payload)
                        self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ssl.SSLError):
            self.close_connection = True
        except OSError as err:
            self.close_connection = True
            try:
                self.send_error(502, f"Upstream Next.js tidak dapat dijangkau: {err}")
            except OSError:
                pass
        finally:
            conn.close()

    def do_GET(self):
        self._proxy()

    def do_POST(self):
        self._proxy()

    def do_PATCH(self):
        self._proxy()

    def do_PUT(self):
        self._proxy()

    def do_DELETE(self):
        self._proxy()

    def do_OPTIONS(self):
        self._proxy()

    def do_HEAD(self):
        self._proxy()


def start_https_lan_proxy(web_port, https_port, lan_ips):
    cert_file, key_file = ensure_lan_tls_cert(lan_ips)

    class Handler(StreamingLanProxyHandler):
        upstream_port = web_port

    try:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(certfile=str(cert_file), keyfile=str(key_file))
        server = ThreadingHTTPSServer(("0.0.0.0", https_port), Handler, ctx)
    except OSError as err:
        raise LauncherError(
            f"Proxy HTTPS LAN gagal aktif pada port {https_port}: {err}. "
            "Pastikan port tersedia; berbagi HTTP tidak diaktifkan."
        ) from err

    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server


def get_local_endpoint(environment):
    base_url = environment.get("LITERTLM_BASE_URL", DEFAULT_BASE_URL).rstrip("/")
    parsed = urllib.parse.urlsplit(base_url)
    if parsed.scheme != "http" or parsed.hostname not in LOOPBACK_HOSTS:
        raise LauncherError(
            "Launcher hanya memulai LiteRT-LM pada endpoint HTTP loopback. "
            "Atur LITERTLM_BASE_URL ke http://127.0.0.1:<port>/v1."
        )
    if parsed.port is None:
        raise LauncherError("LITERTLM_BASE_URL harus menyertakan port LiteRT-LM.")
    return base_url, parsed.port


def find_litert_executable(environment):
    configured = environment.get("LITERTLM_EXECUTABLE", "").strip()
    candidate = shutil.which(configured) if configured and not Path(configured).is_file() else configured
    candidate = candidate or shutil.which("litert-lm")
    if not candidate:
        for path_candidate in (
            Path("/Library/Frameworks/Python.framework/Versions/3.14/bin/litert-lm"),
            Path("/opt/homebrew/bin/litert-lm"),
            Path("/usr/local/bin/litert-lm"),
            Path.home()
            / "Library"
            / "Application Support"
            / "Gemma AI Gallery"
            / "litert-lm-venv"
            / "bin"
            / "litert-lm",
        ):
            if path_candidate.is_file():
                candidate = str(path_candidate)
                break
    if not candidate:
        raise LauncherError(
            "Executable `litert-lm` tidak ditemukan. Pasang LiteRT-LM atau "
            "atur LITERTLM_EXECUTABLE di .env.local."
        )
    return str(Path(candidate).expanduser().resolve())


def read_model_ids(url):
    with urllib.request.urlopen(url, timeout=3) as response:
        payload = json.loads(response.read().decode("utf-8"))
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise LauncherError("Respons LiteRT-LM /v1/models tidak memiliki daftar model.")
    return [
        item["id"]
        for item in payload["data"]
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    ]


def existing_backend_models(url, allow_empty=False):
    try:
        models = read_model_ids(url)
    except urllib.error.HTTPError as error:
        raise LauncherError(
            f"Endpoint {url} merespons HTTP {error.code}, bukan API model LiteRT-LM."
        ) from error
    except urllib.error.URLError:
        return None
    except (TimeoutError, OSError, json.JSONDecodeError) as error:
        raise LauncherError(f"Tidak dapat membaca model dari LiteRT-LM: {error}") from error
    if not models and not allow_empty:
        raise LauncherError(f"LiteRT-LM merespons di {url}, tetapi belum memiliki model aktif.")
    return models


def has_imported_models(executable):
    result = subprocess.run(
        [executable, "list"],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip()
        raise LauncherError(
            f"Tidak dapat memeriksa model LiteRT-LM: {detail or 'perintah list gagal.'}"
        )
    lines = result.stdout.splitlines()
    header_index = next(
        (index for index, line in enumerate(lines) if "MODIFIED" in line),
        None,
    )
    return bool(header_index is not None and any(line.strip() for line in lines[header_index + 1 :]))


def wait_for_models(process, url, timeout):
    deadline = time.monotonic() + timeout
    last_error = "server sedang memuat model"
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise LauncherError(
                f"LiteRT-LM berhenti saat startup (exit code {process.returncode})."
            )
        try:
            models = read_model_ids(url)
            if models:
                return models
            last_error = "server belum melaporkan model aktif"
        except urllib.error.HTTPError as error:
            raise LauncherError(f"LiteRT-LM mengembalikan HTTP {error.code} pada {url}.") from error
        except urllib.error.URLError as error:
            last_error = str(error.reason)
        except (TimeoutError, OSError, json.JSONDecodeError) as error:
            last_error = str(error)
        time.sleep(1)
    raise LauncherError(f"LiteRT-LM belum siap setelah {timeout} detik: {last_error}")


def stop_process(process):
    if process is None or process.poll() is not None:
        return
    try:
        if os.name == "nt":
            process.terminate()
        else:
            pgid = os.getpgid(process.pid)
            if pgid == process.pid:
                os.killpg(pgid, signal.SIGTERM)
            else:
                process.terminate()
    except OSError:
        process.terminate()
    try:
        process.wait(timeout=15)
    except subprocess.TimeoutExpired:
        try:
            if os.name == "nt":
                process.kill()
            else:
                pgid = os.getpgid(process.pid)
                if pgid == process.pid:
                    os.killpg(pgid, signal.SIGKILL)
                else:
                    process.kill()
        except OSError:
            process.kill()
        process.wait()


def find_npm():
    npm = shutil.which("npm")
    if npm:
        return npm
    for candidate in (
        "/opt/homebrew/bin/npm",
        "/usr/local/bin/npm",
        str(Path.home() / ".nvm" / "current" / "bin" / "npm"),
    ):
        if Path(candidate).is_file():
            return candidate
    return None


def run():
    parser = argparse.ArgumentParser(description="EduVis Chrome On-Device AI Studio Local & LAN Launcher")
    parser.add_argument(
        "--share",
        action="store_true",
        help="Bagikan aplikasi ke jaringan Wi-Fi/LAN (bind 0.0.0.0 + HTTPS TLS proxy pada port 3444).",
    )
    parser.add_argument(
        "--prod",
        action="store_true",
        help="Jalankan build produksi (`next start`) bila `.next` tersedia.",
    )
    parser.add_argument(
        "--dev",
        action="store_true",
        help="Paksa mode pengembangan (`next dev`) walau build produksi `.next` tersedia.",
    )
    parser.add_argument(
        "--backend-only",
        action="store_true",
        help="Jalankan LiteRT-LM saja tanpa memulai server web.",
    )
    parser.add_argument(
        "--desktop-supervised",
        action="store_true",
        help="Terima permintaan shutdown melalui stdin untuk proses aplikasi desktop.",
    )
    parser.add_argument(
        "--allow-missing-model",
        action="store_true",
        help="Jalankan antarmuka meskipun belum ada model LiteRT-LM yang diimpor.",
    )
    parser.add_argument(
        "--web-only",
        action="store_true",
        help="Jalankan server web dan HTTPS LAN proxy tanpa memulai LiteRT-LM.",
    )
    parser.add_argument("--port", type=int, default=DEFAULT_WEB_PORT)
    parser.add_argument("--https-port", type=int, default=DEFAULT_HTTPS_PORT)
    args = parser.parse_args()

    file_environment = read_project_env()
    environment = {**file_environment, **os.environ}
    environment.setdefault("LITERTLM_BASE_URL", DEFAULT_BASE_URL)

    # Ensure common macOS Node/Homebrew bins are on PATH when launched from Finder .app
    extra_paths = [] if os.name == "nt" else [
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/Library/Frameworks/Python.framework/Versions/3.14/bin",
    ]
    current_path = environment.get("PATH", "")
    environment["PATH"] = os.pathsep.join([*extra_paths, current_path])
    environment["PORT"] = str(args.port)
    environment["LITERT_LAN_HTTPS_PORT"] = str(args.https_port)

    share_enabled = args.share or environment.get("LITERT_NETWORK_SHARE", "1").strip() in (
        "1",
        "true",
        "yes",
    )

    litert_process = None
    models = []
    if not args.web_only:
        base_url, port = get_local_endpoint(environment)
        models_url = f"{base_url}/models"

        models = existing_backend_models(
            models_url,
            allow_empty=args.allow_missing_model,
        )
        if models == []:
            print(
                "[launcher] Belum ada model LiteRT-LM; antarmuka tetap akan dijalankan.",
                flush=True,
            )
        elif models is None:
            executable = find_litert_executable(environment)
            version = subprocess.run(
                [executable, "--version"],
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )
            if version.returncode != 0:
                raise LauncherError(f"LiteRT-LM executable tidak dapat dijalankan: {version.stderr.strip()}")

            if args.allow_missing_model and not has_imported_models(executable):
                print(
                    "[launcher] Belum ada model LiteRT-LM; antarmuka tetap akan dijalankan.",
                    flush=True,
                )
            else:
                command = [executable, "serve", "--host", "127.0.0.1", "--port", str(port)]
                config_dir = Path(environment.get("LITERT_LM_DIR", "~/.litert-lm")).expanduser()
                config_path = config_dir / "config.json"
                if config_path.is_file():
                    command.extend(["--config", str(config_path)])

                print(f"[launcher] Menjalankan {version.stdout.strip()} pada 127.0.0.1:{port}", flush=True)
                litert_process = subprocess.Popen(command, cwd=PROJECT_DIR, env=environment)
                try:
                    timeout = int(environment.get("LITERTLM_STARTUP_TIMEOUT", "300"))
                except ValueError as error:
                    stop_process(litert_process)
                    raise LauncherError("LITERTLM_STARTUP_TIMEOUT harus berupa angka detik.") from error
                if timeout <= 0:
                    stop_process(litert_process)
                    raise LauncherError("LITERTLM_STARTUP_TIMEOUT harus lebih besar dari nol.")

                try:
                    models = wait_for_models(litert_process, models_url, timeout)
                except LauncherError:
                    stop_process(litert_process)
                    raise
                print(f"[launcher] Model siap: {', '.join(models)}", flush=True)
        else:
            print(f"[launcher] Memakai LiteRT-LM yang sudah berjalan: {', '.join(models)}", flush=True)

        selected_model = environment.get("LITERTLM_MODEL", "").strip()
        if selected_model and (models is None or selected_model not in models):
            stop_process(litert_process)
            available_models = ", ".join(models or [])
            raise LauncherError(
                f"Model '{selected_model}' tidak tersedia. Model terdaftar: {available_models}."
            )

    if args.backend_only:
        if litert_process is None:
            return 0
        print("[launcher] LiteRT-LM aktif; menunggu aplikasi ditutup.", flush=True)
        shutdown_requested = threading.Event()
        if args.desktop_supervised:
            def wait_for_shutdown_request():
                try:
                    for line in sys.stdin:
                        if line.strip() == "EDUVIS_DESKTOP_SHUTDOWN":
                            shutdown_requested.set()
                            return
                except OSError as error:
                    print(f"[launcher] Tidak dapat membaca sinyal shutdown: {error}", file=sys.stderr)

            threading.Thread(target=wait_for_shutdown_request, daemon=True).start()
        try:
            while not shutdown_requested.wait(3600):
                pass
        except KeyboardInterrupt:
            return 0
        finally:
            stop_process(litert_process)

    bind_host = "127.0.0.1"
    lan_ips = get_lan_ipv4_addresses() if share_enabled else []
    https_server = None
    if share_enabled:
        try:
            https_server = start_https_lan_proxy(args.port, args.https_port, lan_ips)
        except LauncherError:
            stop_process(litert_process)
            raise

    standalone_server = environment.get("LITERT_NEXT_SERVER", "").strip()
    if standalone_server:
        node = environment.get("LITERT_NODE_EXECUTABLE", "").strip() or shutil.which("node")
        if not node or not Path(node).is_file():
            stop_process(litert_process)
            raise LauncherError("Runtime Node.js yang dibundel tidak ditemukan.")
        if not Path(standalone_server).is_file():
            stop_process(litert_process)
            raise LauncherError("Server produksi Next.js yang dibundel tidak ditemukan.")
        use_prod = True
        npm_cmd = [node, standalone_server]
    else:
        npm = find_npm()
        if not npm:
            stop_process(litert_process)
            raise LauncherError("npm tidak ditemukan di PATH.")
        use_prod = (
            (not args.dev)
            and (args.prod or share_enabled)
            and (PROJECT_DIR / ".next" / "BUILD_ID").is_file()
        )
        npm_cmd = (
            [npm, "run", "start", "--", "--hostname", bind_host, "--port", str(args.port)]
            if use_prod
            else [npm, "run", "dev", "--", "--hostname", bind_host, "--port", str(args.port)]
        )

    mode_label = "produksi (next start)" if use_prod else "pengembangan (next dev)"
    print(f"[launcher] Menjalankan EduVis Chrome On-Device AI Studio [{mode_label}] di http://127.0.0.1:{args.port}", flush=True)
    if share_enabled and lan_ips:
        for ip in lan_ips:
            print(f"[launcher] Share LAN HTTPS: https://{ip}:{args.https_port}", flush=True)

    environment["HOSTNAME"] = bind_host
    environment["PORT"] = str(args.port)
    environment["NEXT_TELEMETRY_DISABLED"] = "1"
    app_process = subprocess.Popen(npm_cmd, cwd=PROJECT_DIR, env=environment, start_new_session=True)
    try:
        return app_process.wait()
    except KeyboardInterrupt:
        return 130
    finally:
        if https_server:
            https_server.shutdown()
            https_server.server_close()
        stop_process(app_process)
        stop_process(litert_process)
        if litert_process:
            print("[launcher] LiteRT-LM dihentikan.", flush=True)


def main():
    def handle_termination(_signum, _frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, handle_termination)
    try:
        return run()
    except LauncherError as error:
        print(f"[launcher] ERROR: {error}", file=sys.stderr, flush=True)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
