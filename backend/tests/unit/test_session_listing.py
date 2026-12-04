from datetime import datetime, timezone

from app.services.session_policy import (
    describe_device,
    ended_message,
    mask_ip,
    public_session,
)

CHROME_WIN = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)
SAFARI_IPHONE = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
)
EDGE_WIN = CHROME_WIN + " Edg/126.0.0.0"


def test_describe_device_names_browser_and_system():
    assert describe_device(CHROME_WIN) == "Chrome on Windows"
    assert describe_device(SAFARI_IPHONE) == "Safari on iPhone"
    assert describe_device(EDGE_WIN) == "Edge on Windows"


def test_describe_device_falls_back_without_user_agent():
    assert describe_device(None, "Web") == "Unknown device"
    assert describe_device(None, "Work laptop") == "Work laptop"


def test_mask_ip_hides_host_part():
    assert mask_ip("41.90.12.7") == "41.90.x.x"
    assert mask_ip("2001:db8:85a3::1") == "2001:db8:…"
    assert mask_ip(None) is None


def test_public_session_marks_current_and_hides_secrets():
    when = datetime(2026, 12, 1, 9, 30, tzinfo=timezone.utc)
    row = {
        "_id": "abc",
        "sid": "sid-1",
        "user_agent": CHROME_WIN,
        "ip_address": "41.90.12.7",
        "created_at": when,
        "token_hash": "secret",
    }
    out = public_session(row, "sid-1")
    assert out["is_current"] is True
    assert out["label"] == "Chrome on Windows"
    assert out["device_type"] == "desktop"
    assert out["last_active_at"] == when.isoformat()
    assert "token_hash" not in out and out["ip"] == "41.90.x.x"
    assert public_session(row, "other")["is_current"] is False


def test_user_revoked_message():
    assert "another device" in ended_message({"revoked_reason": "user_revoked"})
