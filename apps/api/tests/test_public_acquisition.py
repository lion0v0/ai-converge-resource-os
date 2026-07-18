from __future__ import annotations

import ipaddress

import httpx
import pytest

from app.public_acquisition import (
    PublicAcquisitionError,
    download_public_resource,
    ensure_public_destination,
)


def test_public_destination_rejects_hostname_resolving_to_private_address():
    def resolve_private(_hostname: str) -> list[ipaddress.IPv4Address]:
        return [ipaddress.ip_address("127.0.0.1")]

    with pytest.raises(PublicAcquisitionError, match="public address"):
        ensure_public_destination("https://public.example.edu/file.pdf", resolver=resolve_private)


@pytest.mark.anyio
async def test_public_download_rechecks_redirect_target_and_never_sends_credentials(tmp_path):
    requests: list[httpx.Request] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path == "/first.pdf":
            return httpx.Response(302, headers={"location": "https://private.example.edu/secret.pdf"})
        raise AssertionError(f"unexpected request {request.url}")

    def resolver(hostname: str) -> list[ipaddress.IPv4Address]:
        return [ipaddress.ip_address("10.0.0.9" if hostname == "private.example.edu" else "203.0.113.8")]

    with pytest.raises(PublicAcquisitionError, match="public address"):
        await download_public_resource(
            "https://public.example.edu/first.pdf",
            destination_root=tmp_path,
            transport=httpx.MockTransport(handler),
            resolver=resolver,
        )

    assert len(requests) == 1
    assert "cookie" not in requests[0].headers
    assert "authorization" not in requests[0].headers
    assert not list(tmp_path.rglob("*"))


@pytest.mark.anyio
async def test_public_download_writes_allowed_file_and_returns_checksum(tmp_path):
    content = b"public course note"

    async def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            headers={"content-type": "text/plain", "content-disposition": 'attachment; filename="course-note.txt"'},
            content=content,
        )

    result = await download_public_resource(
        "https://public.example.edu/notes",
        destination_root=tmp_path,
        transport=httpx.MockTransport(handler),
        resolver=lambda _hostname: [ipaddress.ip_address("203.0.113.8")],
    )

    assert result.filename == "course-note.txt"
    assert result.file_path.read_bytes() == content
    assert result.file_size == len(content)
    assert result.sha256 == "6f45b83caa8fafc72c5e127a7900df30b033e44ec1367dfc930eae66dfdc2d69"
