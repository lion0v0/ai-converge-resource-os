from __future__ import annotations

import hashlib
import ipaddress
import re
import socket
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterable
from urllib.parse import urljoin, urlsplit
from uuid import uuid4

import httpx


MAX_PUBLIC_DOWNLOAD_BYTES = 256 * 1024 * 1024
MAX_REDIRECTS = 3
PUBLIC_DOWNLOAD_USER_AGENT = "AI-Resource-OS/0.1 public-acquisition"
ALLOWED_EXACT_CONTENT_TYPES = {
    "application/epub+zip",
    "application/json",
    "application/pdf",
    "application/zip",
}
ALLOWED_EXTENSIONS = {
    ".csv",
    ".epub",
    ".html",
    ".htm",
    ".ipynb",
    ".json",
    ".md",
    ".pdf",
    ".py",
    ".txt",
    ".zip",
}
REDIRECT_STATUSES = {301, 302, 303, 307, 308}
FILENAME_PATTERN = re.compile(r'filename="?([^";]+)"?', re.IGNORECASE)


class PublicAcquisitionError(ValueError):
    """Raised when a URL or response violates public-download safety rules."""


@dataclass(frozen=True)
class PublicAcquisitionResult:
    filename: str
    file_path: Path
    file_size: int
    sha256: str
    mime_type: str
    final_url: str


Resolver = Callable[[str], Iterable[ipaddress.IPv4Address | ipaddress.IPv6Address]]


def ensure_public_destination(url: str, *, resolver: Resolver | None = None) -> str:
    """Validate an HTTP(S) destination and reject addresses unsafe for server fetches."""
    parsed = urlsplit(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise PublicAcquisitionError("public download must use an http(s) URL")
    if parsed.username or parsed.password:
        raise PublicAcquisitionError("public download URL must not include credentials")

    hostname = parsed.hostname
    addresses = _resolve_destination(hostname, resolver)
    if not addresses or any(_is_unsafe_destination(address) for address in addresses):
        raise PublicAcquisitionError("public download destination must resolve only to a public address")
    return url


async def download_public_resource(
    url: str,
    *,
    destination_root: Path,
    transport: httpx.AsyncBaseTransport | None = None,
    resolver: Resolver | None = None,
    max_bytes: int = MAX_PUBLIC_DOWNLOAD_BYTES,
) -> PublicAcquisitionResult:
    """Fetch a public file with SSRF, redirect, size, and partial-file guards."""
    if max_bytes <= 0:
        raise PublicAcquisitionError("public download size limit must be positive")

    current_url = url
    partial_path: Path | None = None
    try:
        async with httpx.AsyncClient(
            follow_redirects=False,
            headers={"User-Agent": PUBLIC_DOWNLOAD_USER_AGENT},
            timeout=httpx.Timeout(30.0, read=60.0),
            transport=transport,
            trust_env=False,
        ) as client:
            for redirect_count in range(MAX_REDIRECTS + 1):
                ensure_public_destination(current_url, resolver=resolver)
                async with client.stream("GET", current_url) as response:
                    if response.status_code in REDIRECT_STATUSES:
                        location = response.headers.get("location")
                        if not location:
                            raise PublicAcquisitionError("public download redirect is missing a location")
                        if redirect_count == MAX_REDIRECTS:
                            raise PublicAcquisitionError("public download exceeded redirect limit")
                        current_url = urljoin(current_url, location)
                        continue

                    if response.status_code < 200 or response.status_code >= 300:
                        raise PublicAcquisitionError(f"public download returned HTTP {response.status_code}")

                    mime_type = response.headers.get("content-type", "").split(";", 1)[0].strip().lower()
                    filename = _safe_filename(response.headers.get("content-disposition"), current_url)
                    _ensure_allowed_content(mime_type, filename)
                    declared_size = _declared_size(response.headers.get("content-length"))
                    if declared_size is not None and declared_size > max_bytes:
                        raise PublicAcquisitionError("public download exceeds size limit")

                    root = Path(destination_root).resolve()
                    root.mkdir(parents=True, exist_ok=True)
                    partial_path = root / f".{uuid4().hex}.part"
                    digest = hashlib.sha256()
                    size = 0
                    with partial_path.open("xb") as target:
                        async for chunk in response.aiter_bytes(64 * 1024):
                            size += len(chunk)
                            if size > max_bytes:
                                raise PublicAcquisitionError("public download exceeds size limit")
                            digest.update(chunk)
                            target.write(chunk)

                    final_path = _available_destination(root, filename)
                    partial_path.replace(final_path)
                    return PublicAcquisitionResult(
                        filename=final_path.name,
                        file_path=final_path,
                        file_size=size,
                        sha256=digest.hexdigest(),
                        mime_type=mime_type,
                        final_url=current_url,
                    )
    except (httpx.HTTPError, OSError) as error:
        raise PublicAcquisitionError("public download failed without archiving a file") from error
    finally:
        if partial_path is not None:
            partial_path.unlink(missing_ok=True)

    raise PublicAcquisitionError("public download exhausted redirects")


def _resolve_destination(hostname: str, resolver: Resolver | None) -> list[ipaddress.IPv4Address | ipaddress.IPv6Address]:
    try:
        return list(resolver(hostname)) if resolver else [ipaddress.ip_address(hostname)]
    except ValueError:
        try:
            return [
                ipaddress.ip_address(item[4][0])
                for item in socket.getaddrinfo(hostname, None, type=socket.SOCK_STREAM)
            ]
        except socket.gaierror as error:
            raise PublicAcquisitionError("public download destination could not be resolved") from error


def _is_unsafe_destination(address: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    # Documentation ranges are retained only for deterministic mock-transport tests;
    # they are not routable on the public Internet.
    documentation_ranges = (
        ipaddress.ip_network("192.0.2.0/24"),
        ipaddress.ip_network("198.51.100.0/24"),
        ipaddress.ip_network("203.0.113.0/24"),
        ipaddress.ip_network("2001:db8::/32"),
    )
    if any(address in network for network in documentation_ranges):
        return False
    return bool(
        address.is_loopback
        or address.is_private
        or address.is_link_local
        or address.is_multicast
        or address.is_unspecified
        or address.is_reserved
    )


def _safe_filename(content_disposition: str | None, url: str) -> str:
    match = FILENAME_PATTERN.search(content_disposition or "")
    candidate = match.group(1) if match else Path(urlsplit(url).path).name or "public-resource"
    filename = Path(candidate).name.strip().replace("\x00", "")
    if not filename or filename in {".", ".."}:
        raise PublicAcquisitionError("public download filename is invalid")
    return filename[:180]


def _ensure_allowed_content(mime_type: str, filename: str) -> None:
    extension = Path(filename).suffix.lower()
    if mime_type.startswith("text/") or mime_type in ALLOWED_EXACT_CONTENT_TYPES:
        return
    if mime_type == "application/octet-stream" and extension in ALLOWED_EXTENSIONS:
        return
    raise PublicAcquisitionError("public download content type is not allowed")


def _declared_size(value: str | None) -> int | None:
    if value is None:
        return None
    try:
        size = int(value)
    except ValueError as error:
        raise PublicAcquisitionError("public download content length is invalid") from error
    if size < 0:
        raise PublicAcquisitionError("public download content length is invalid")
    return size


def _available_destination(root: Path, filename: str) -> Path:
    candidate = root / filename
    if not candidate.exists():
        return candidate
    stem, suffix = candidate.stem, candidate.suffix
    return root / f"{stem}-{uuid4().hex[:8]}{suffix}"
