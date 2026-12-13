"""Access check for the WebSocket: the client sends ISL_TOKEN as ?token=...; no ISL_TOKEN set means open."""
import hmac


def allowed(secret, given):
    if not secret:
        return True
    return hmac.compare_digest(secret.encode(), (given or "").encode())  # constant time: no timing leak


if __name__ == "__main__":
    assert allowed("", None) and allowed("", "x")
    assert allowed("s3cret", "s3cret")
    assert not allowed("s3cret", None) and not allowed("s3cret", "") and not allowed("s3cret", "s3cre")
    print("auth ok")
