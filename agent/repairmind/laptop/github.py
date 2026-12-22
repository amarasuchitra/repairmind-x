"""Reading a public GitHub link: the repository's front page, a folder or one file. Read-only, github.com only."""

from __future__ import annotations

import re
from urllib.parse import quote, unquote, urlsplit

import httpx

from .projects import LaptopError, clip, is_secret

API = "https://api.github.com"
NAME = re.compile(r"^[\w.-]{1,100}$")
HEADERS = {"User-Agent": "repairmind-x", "X-GitHub-Api-Version": "2022-11-28"}


def parse(url: str) -> tuple[str, str, str, str]:
    """(owner, repo, branch, path) from a GitHub address; branch and path may be empty."""
    u = urlsplit(url.strip() if "://" in url else "https://" + url.strip())
    bits = [unquote(b) for b in u.path.split("/") if b]
    if (u.hostname or "").lower() not in ("github.com", "www.github.com") or len(bits) < 2:
        raise LaptopError("That isn't a GitHub repository link (https://github.com/owner/name).")
    owner, repo = bits[0], bits[1].removesuffix(".git")
    if not NAME.match(owner) or not NAME.match(repo) or repo in (".", "..") or owner in (".", "..") or ".." in bits:
        raise LaptopError("That isn't a GitHub repository link.")
    if len(bits) >= 4 and bits[2] in ("tree", "blob"):
        return owner, repo, bits[3], "/".join(bits[4:])
    return owner, repo, "", ""


async def _get(client: httpx.AsyncClient, path: str, raw: bool = False, **params) -> httpx.Response:
    accept = "application/vnd.github.raw+json" if raw else "application/vnd.github+json"
    try:
        r = await client.get(API + path, params={k: v for k, v in params.items() if v}, headers={**HEADERS, "Accept": accept})
    except httpx.HTTPError:
        raise LaptopError("Couldn't reach GitHub.")
    if r.status_code in (403, 429):
        raise LaptopError("GitHub is limiting how often this computer can look. Try again in a few minutes.")
    return r


async def read(url: str, path: str = "", client: httpx.AsyncClient | None = None) -> str:
    owner, repo, ref, inner = parse(url)
    path = (path or inner).replace("\\", "/").strip("/ ")
    if ".." in path.split("/"):
        raise LaptopError("That isn't a file in the repository.")
    base = f"/repos/{owner}/{repo}"
    async with client or httpx.AsyncClient(timeout=15, follow_redirects=True) as c:
        info = await _get(c, base)
        if info.status_code != 200:
            raise LaptopError(f"GitHub doesn't show {owner}/{repo} to the public: it is private or the link is wrong. If there is a copy "
                              "on the laptop, read it there with use_laptop; if not, use_laptop can clone it.")
        listing = await _get(c, f"{base}/contents/{quote(path)}", ref=ref)
        if listing.status_code != 200:
            if path:
                raise LaptopError(f"{owner}/{repo} has no \"{path}\"" + (f" on {ref}." if ref else "."))
            return f"{owner}/{repo} is empty."
        body = listing.json()
        if isinstance(body, dict):
            if is_secret(path):
                raise LaptopError("That file may hold passwords or keys, so RepairMind doesn't open it.")
            text = (await _get(c, f"{base}/contents/{quote(path)}", raw=True, ref=ref)).content[:200_000]
            if b"\0" in text[:4000]:
                raise LaptopError(f"{path} isn't a text file.")
            return f"{owner}/{repo}: {path}\n{clip(text.decode(errors='replace'))}"
        names = ", ".join(f["name"] + ("/" if f["type"] == "dir" else "") for f in body[:80])
        if path:
            return f"{owner}/{repo}: {path}/ has: {names}"
        readme = await _get(c, f"{base}/readme", raw=True, ref=ref)
        meta = info.json()
        about = [f"{owner}/{repo}: {meta.get('description') or 'no description'}",
                 f"Language: {meta.get('language') or 'unknown'}. Main branch: {meta.get('default_branch')}. Last push: {str(meta.get('pushed_at'))[:10]}.",
                 f"Files: {names}"]
        if readme.status_code == 200:
            about.append("README:\n" + clip(readme.text, 3500))
        return "\n".join(about)
