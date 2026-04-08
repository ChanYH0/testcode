import React, { useEffect, useMemo, useRef, useState } from "react";

import { ApiClient } from "../util/api.js";
import { E2EEEngine } from "../util/e2ee.js";
import { createSocket } from "../util/realtime.js";

const TTL_OPTIONS = [
  { label: "No expiry", value: 0 },
  { label: "30 seconds", value: 30_000 },
  { label: "2 minutes", value: 2 * 60_000 }
];

const pageWrap = {
  minHeight: "100vh",
  boxSizing: "border-box",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  padding: "32px 20px",
  fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif",
  fontSize: 18,
  lineHeight: 1.5,
  background: "#f5f7fa"
};

const contentCol = {
  width: "100%",
  maxWidth: 1040,
  margin: "0 auto",
  textAlign: "center"
};

const inputStyle = {
  width: "100%",
  fontSize: 17,
  padding: "10px 12px",
  borderRadius: 6,
  border: "1px solid #bbb",
  boxSizing: "border-box"
};

const btnStyle = {
  fontSize: 17,
  padding: "10px 18px",
  borderRadius: 6,
  cursor: "pointer"
};

export function App() {
  const api = useMemo(() => new ApiClient(), []);
  const [health, setHealth] = useState(null);
  const [error, setError] = useState("");

  const [e2ee, setE2ee] = useState(null);
  const [identityFp, setIdentityFp] = useState("");
  const [e2eeError, setE2eeError] = useState("");

  const [me, setMe] = useState(null);
  const [authView, setAuthView] = useState("login");
  const [authForm, setAuthForm] = useState({ username: "", password: "", otp: "" });
  const [authError, setAuthError] = useState("");
  const [registerOtpInfo, setRegisterOtpInfo] = useState(null);

  const [friends, setFriends] = useState([]);
  const friendsRef = useRef([]);
  friendsRef.current = friends;
  const pendingCiphertextsRef = useRef([]);
  const [friendRequests, setFriendRequests] = useState([]);
  const [socket, setSocket] = useState(null);

  const [selectedFriend, setSelectedFriend] = useState(null);
  const [messagesByConv, setMessagesByConv] = useState({});
  const [chatInput, setChatInput] = useState("");
  const [ttlMs, setTtlMs] = useState(0);

  const expiryTimersRef = useRef(new Map());

  useEffect(() => {
    api
      .health()
      .then((h) => setHealth(h))
      .catch((e) => setError(String(e?.message || e)));
  }, [api]);

  useEffect(() => {
    setE2eeError("");
    const engine = new E2EEEngine({
      usernameGetter: () => me?.username || ""
    });
    engine
      .init()
      .then(() => {
        setE2ee(engine);
        setIdentityFp(engine.getIdentityFingerprint());
        setE2eeError("");
      })
      .catch((e) => {
        setE2ee(null);
        setIdentityFp("");
        setE2eeError(String(e?.message || e));
      });
  }, [me?.username]);

  useEffect(() => {
    if (!me || !api.token || !e2ee) return;
    const s = createSocket({
      baseUrl: api.baseUrl,
      token: api.token,
      onIncoming: (payload) => {
        handleIncomingCiphertext(payload);
      }
    });
    setSocket(s);
    return () => {
      s.disconnect();
    };
  }, [me, api.token, e2ee]);

  // If messages arrive before friends are loaded, buffer and retry.
  useEffect(() => {
    if (!me || !e2ee) return;
    if (!friends || friends.length === 0) return;
    if (pendingCiphertextsRef.current.length === 0) return;
    const pending = pendingCiphertextsRef.current;
    pendingCiphertextsRef.current = [];
    pending.forEach((p) => handleIncomingCiphertext(p, { allowBuffer: false }));
  }, [friends, me, e2ee]);

  function convIdForUser(username) {
    if (!me) return null;
    return e2ee.conversationIdFor(me.username, username);
  }

  function pushMessageToState(convId, msg) {
    setMessagesByConv((prev) => {
      const existing = prev[convId] || [];
      const all = [...existing, msg];
      return { ...prev, [convId]: all.slice(-100) };
    });
  }

  function scheduleExpiry(convId, msgId, expiresAtMs) {
    if (!expiresAtMs) return;
    const delay = expiresAtMs - Date.now();
    if (!(delay > 0) || delay > 7 * 24 * 60 * 60 * 1000) return;

    const key = `${convId}:${msgId}`;
    const existing = expiryTimersRef.current.get(key);
    if (existing) clearTimeout(existing);

    const t = setTimeout(() => {
      expiryTimersRef.current.delete(key);
      setMessagesByConv((prev) => {
        const list = prev[convId] || [];
        const filtered = list.filter((m) => m.id !== msgId);
        return filtered.length === list.length ? prev : { ...prev, [convId]: filtered };
      });
    }, delay);
    expiryTimersRef.current.set(key, t);
  }

  useEffect(() => {
    return () => {
      for (const t of expiryTimersRef.current.values()) clearTimeout(t);
      expiryTimersRef.current.clear();
    };
  }, []);

  // Backup cleanup: if the tab was suspended/throttled, prune expired messages on a short interval.
  useEffect(() => {
    const id = setInterval(() => {
      const now = Date.now();
      setMessagesByConv((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [cid, list] of Object.entries(prev)) {
          const filtered = (list || []).filter((m) => !m.expiresAtMs || m.expiresAtMs > now);
          if (filtered.length !== (list || []).length) {
            next[cid] = filtered;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(id);
  }, []);

  function loadInitialData() {
    if (!api.token) return;
    api
      .me()
      .then((res) => setMe(res.me))
      .catch(() => {});
    api
      .listFriends()
      .then((res) => setFriends(res.friends || []))
      .catch(() => {});
    api
      .listFriendRequests()
      .then((res) => setFriendRequests(res.requests || []))
      .catch(() => {});
  }

  function handleAuthChange(field, value) {
    setAuthError("");
    setAuthForm((f) => ({ ...f, [field]: value }));
  }

  function registerRequirementMessage(username, password) {
    const issues = [];
    const uname = String(username || "").trim();
    const pwd = String(password || "");
    if (uname.length < 3) issues.push("Username must be at least 3 characters.");
    if (uname.length > 32) issues.push("Username must be at most 32 characters.");
    if (uname && !/^[a-zA-Z0-9_]+$/.test(uname)) {
      issues.push("Username can only contain letters, numbers, and underscore (_).");
    }
    if (pwd.length < 10) issues.push("Password must be at least 10 characters.");
    if (pwd.length > 128) issues.push("Password must be at most 128 characters.");
    if (issues.length === 0) return "";
    return `Registration requirements: ${issues.join(" ")}`;
  }

  async function handleRegister(e) {
    e.preventDefault();
    if (!e2ee) return;
    const requirementMessage = registerRequirementMessage(
      authForm.username,
      authForm.password
    );
    if (requirementMessage) {
      setAuthError(requirementMessage);
      return;
    }
    try {
      const identityPkB64 = e2ee.getIdentityPublicKeyB64();
      const res = await api.register({
        username: authForm.username,
        password: authForm.password,
        identityPkB64
      });
      setRegisterOtpInfo({
        otpauth: res.otpauth,
        totpSecret: res.totpSecret
      });
      setAuthError("");
    } catch (err) {
      setAuthError(err.message || String(err));
    }
  }

  async function handleLogin(e) {
    e.preventDefault();
    try {
      const res = await api.login({
        username: authForm.username,
        password: authForm.password,
        otp: authForm.otp
      });
      api.setToken(res.token);
      setMe(res.me);
      loadInitialData();
      setRegisterOtpInfo(null);
      setAuthError("");

      // If the browser identity key changed (e.g. cleared storage), update the server
      // so other users encrypt to the correct key going forward.
      try {
        const localPk = e2ee?.getIdentityPublicKeyB64?.() || "";
        const serverPk = res.me?.identityPkB64 || "";
        if (localPk && serverPk && localPk !== serverPk) {
          await api.updateIdentityKey({ identityPkB64: localPk, otp: authForm.otp });
          const refreshed = await api.me();
          setMe(refreshed.me);
        }
      } catch {
        // If this fails, messaging may not work; user will see key-change warnings.
      }
    } catch (err) {
      setAuthError(err.message || String(err));
    }
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {}
    api.setToken("");
    setMe(null);
    setFriends([]);
    setFriendRequests([]);
    setMessagesByConv({});
    setSelectedFriend(null);
  }

  async function handleSendFriendRequest() {
    const target = window.prompt("Enter username to add as friend:");
    if (!target) return;
    try {
      await api.sendFriendRequest(target);
      const res = await api.listFriendRequests();
      setFriendRequests(res.requests || []);
      alert("Friend request sent.");
    } catch (err) {
      alert(err.message || String(err));
    }
  }

  async function handleFriendRequestAction(id, action) {
    try {
      await api.actOnFriendRequest({ requestId: id, action });
      const [frRes, friendsRes] = await Promise.all([
        api.listFriendRequests(),
        api.listFriends()
      ]);
      setFriendRequests(frRes.requests || []);
      setFriends(friendsRes.friends || []);
    } catch (err) {
      alert(err.message || String(err));
    }
  }

  function currentMessages() {
    if (!me || !selectedFriend) return [];
    const convId = convIdForUser(selectedFriend.username);
    return messagesByConv[convId] || [];
  }

  function markConversationSeen(friendUsername) {
    if (!me || !friendUsername) return;
    const convId = convIdForUser(friendUsername);
    setMessagesByConv((prev) => {
      const list = prev[convId];
      if (!list || list.length === 0) return prev;
      const updated = list.map((m) =>
        !m.isMine ? { ...m, seen: true } : m
      );
      return { ...prev, [convId]: updated };
    });
  }

  async function handleSendMessage(e) {
    e.preventDefault();
    if (!socket || !e2ee || !me || !selectedFriend) return;
    const text = chatInput.trim();
    if (!text) return;
    const ttl = Number(ttlMs) || 0;

    try {
      const { header, body } = e2ee.encryptFor({
        toUsername: selectedFriend.username,
        toIdentityPkB64: selectedFriend.identityPkB64,
        type: "MSG",
        logicalContent: { kind: "text", text },
        ttlMs: ttl || undefined
      });

      const convId = header.convId;
      const localMsg = {
        id: header.msgId,
        from: me.username,
        to: selectedFriend.username,
        text,
        sentAtMs: header.sentAtMs,
        expiresAtMs: header.expiresAtMs,
        status: "SENT",
        isMine: true
      };
      pushMessageToState(convId, localMsg);
      scheduleExpiry(convId, header.msgId, header.expiresAtMs);
      setChatInput("");

      socket.emit(
        "send_ciphertext",
        { toUsername: selectedFriend.username, header, body },
        (ack) => {
          if (!ack?.ok) {
            alert(ack?.error || "Send failed");
          }
        }
      );
    } catch (err) {
      alert(err.message || String(err));
    }
  }

  function markDelivered(convId, msgId) {
    setMessagesByConv((prev) => {
      const msgs = prev[convId];
      if (!msgs) return prev;
      const updated = msgs.map((m) =>
        m.id === msgId ? { ...m, status: "DELIVERED" } : m
      );
      return { ...prev, [convId]: updated };
    });
  }

  function handleIncomingCiphertext({ header, body }, { allowBuffer = true } = {}) {
    if (!e2ee || !me) return;

    const from = header.from;
    const to = header.to;
    const convId = header.convId;

    const friendsList = friendsRef.current;
    const peer =
      friendsList.find((f) => f.username === from) ||
      (from === me.username
        ? friendsList.find((f) => f.username === to)
        : null);
    if (!peer) {
      if (allowBuffer) {
        // Usually happens right after login: socket receives queued messages
        // before /api/friends finishes loading.
        pendingCiphertextsRef.current.push({ header, body });
      }
      return;
    }

    const peerInfo = e2ee.notePeerIdentity(peer.username, peer.identityPkB64);

    const result = e2ee.decryptIncoming({
      header,
      body,
      fromIdentityPkB64: peer.identityPkB64
    });
    if (!result) return;

    const now = Date.now();
    if (header.expiresAtMs && header.expiresAtMs <= now) {
      return;
    }

    if (header.type === "ACK") {
      const ackFor = result.plaintext?.content?.ackFor;
      if (ackFor) {
        markDelivered(convId, ackFor);
      }
      return;
    }

    const logical = result.plaintext?.content;
    if (logical?.kind === "text") {
      const msg = {
        id: header.msgId,
        from,
        to,
        text: logical.text,
        sentAtMs: header.sentAtMs,
        expiresAtMs: header.expiresAtMs,
        status: "DELIVERED",
        isMine: from === me.username,
        seen: selectedFriend?.username === from,
        peerFingerprintChanged: peerInfo.changed
      };
      pushMessageToState(convId, msg);
      scheduleExpiry(convId, header.msgId, header.expiresAtMs);

      if (from !== me.username) {
        const { header: ackHeader, body: ackBody } = e2ee.encryptFor({
          toUsername: from,
          toIdentityPkB64: peer.identityPkB64,
          type: "ACK",
          logicalContent: { ackFor: header.msgId }
        });
        socket?.emit("send_ciphertext", {
          toUsername: from,
          header: ackHeader,
          body: ackBody
        });
      }
    }
  }

  function renderAuth() {
    return (
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 28,
          justifyContent: "center",
          alignItems: "flex-start",
          textAlign: "left"
        }}
      >
        <form
          onSubmit={authView === "login" ? handleLogin : handleRegister}
          style={{
            padding: 24,
            border: "1px solid #ccc",
            borderRadius: 12,
            minWidth: 340,
            maxWidth: 440,
            background: "#fff",
            boxShadow: "0 2px 12px rgba(0,0,0,0.06)"
          }}
        >
          <div style={{ marginBottom: 16, fontSize: 21, textAlign: "center" }}>
            <strong>
              {authView === "login"
                ? "Login (password + OTP)"
                : "Register new account"}
            </strong>
          </div>
          <div style={{ marginBottom: 12 }}>
            <label>
              <div style={{ marginBottom: 6, fontSize: 16 }}>Username</div>
              <input
                required
                value={authForm.username}
                onChange={(e) => handleAuthChange("username", e.target.value)}
                style={inputStyle}
              />
            </label>
          </div>
          <div style={{ marginBottom: 12 }}>
            <label>
              <div style={{ marginBottom: 6, fontSize: 16 }}>Password</div>
              <input
                required
                type="password"
                value={authForm.password}
                onChange={(e) => handleAuthChange("password", e.target.value)}
                style={inputStyle}
              />
            </label>
          </div>
          {authView === "login" && (
            <div style={{ marginBottom: 12 }}>
              <label>
                <div style={{ marginBottom: 6, fontSize: 16 }}>OTP (6 digits)</div>
                <input
                  required
                  value={authForm.otp}
                  onChange={(e) => handleAuthChange("otp", e.target.value)}
                  style={inputStyle}
                />
              </label>
            </div>
          )}
          <button type="submit" style={{ ...btnStyle, marginTop: 8, width: "100%" }}>
            {authView === "login" ? "Login" : "Register"}
          </button>
          {authError && (
            <div style={{ marginTop: 12, color: "#b71c1c", fontSize: 15, textAlign: "center" }}>
              {authError}
            </div>
          )}

          <div style={{ marginTop: 16, fontSize: 16, textAlign: "center" }}>
            {authView === "login" ? (
              <button
                type="button"
                onClick={() => setAuthView("register")}
                style={{ padding: 8, border: "none", background: "none", color: "#1565c0", cursor: "pointer", fontSize: 16 }}
              >
                Need an account? Register
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthView("login")}
                style={{ padding: 8, border: "none", background: "none", color: "#1565c0", cursor: "pointer", fontSize: 16 }}
              >
                Already registered? Login
              </button>
            )}
          </div>
        </form>

        <div style={{ flex: "1 1 320px", maxWidth: 460, textAlign: "center" }}>
          <div
            style={{
              padding: 18,
              border: "1px solid #ddd",
              borderRadius: 12,
              marginBottom: 16,
              background: "#fff",
              boxShadow: "0 2px 12px rgba(0,0,0,0.06)"
            }}
          >
            <div style={{ fontWeight: 600, marginBottom: 8, fontSize: 18 }}>
              Identity key fingerprint
            </div>
            {e2eeError ? (
              <div style={{ color: "#b71c1c", fontSize: 15 }}>{e2eeError}</div>
            ) : e2ee ? (
              <code style={{ fontSize: 15, wordBreak: "break-all", display: "block" }}>
                {identityFp || "(generating…)"}
              </code>
            ) : (
              <div>Initializing E2EE…</div>
            )}
            <div style={{ fontSize: 15, marginTop: 10, color: "#555" }}>
              Compare this fingerprint with your contact out-of-band to verify
              identity keys.
            </div>
          </div>
          {registerOtpInfo && (
            <div
              style={{
                padding: 18,
                border: "1px solid #f0b429",
                borderRadius: 12,
                background: "#fff8e1"
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: 8, fontSize: 18 }}>
                OTP enrollment (shown once)
              </div>
              <div style={{ fontSize: 15, marginBottom: 6 }}>
                Secret (for authenticator app):
              </div>
              <code style={{ fontSize: 15, wordBreak: "break-all", display: "block" }}>
                {registerOtpInfo.totpSecret}
              </code>
              <div style={{ fontSize: 15, marginTop: 10 }}>
                Scan/import the otpauth URI with Google Authenticator or
                similar app to generate OTP codes for login.
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  function renderChat() {
    const msgs = currentMessages();
    const convId = selectedFriend && convIdForUser(selectedFriend.username);

    const unreadCountByFriend = {};
    Object.entries(messagesByConv).forEach(([cid, list]) => {
      list.forEach((m) => {
        if (!m.isMine && (!m.seen || false)) {
          const friend =
            me && cid === e2ee.conversationIdFor(me.username, m.from)
              ? m.from
              : null;
          if (friend) {
            unreadCountByFriend[friend] =
              (unreadCountByFriend[friend] || 0) + 1;
          }
        }
      });
    });

    return (
      <div
        style={{
          display: "flex",
          gap: 16,
          height: "72vh",
          maxWidth: 1000,
          width: "100%",
          margin: "0 auto",
          textAlign: "left"
        }}
      >
        <div
          style={{
            width: 280,
            border: "1px solid #ddd",
            borderRadius: 12,
            padding: 12,
            display: "flex",
            flexDirection: "column",
            background: "#fff",
            boxShadow: "0 2px 12px rgba(0,0,0,0.06)"
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 10
            }}
          >
            <strong style={{ fontSize: 19 }}>Contacts</strong>
            <button
              type="button"
              onClick={handleSendFriendRequest}
              style={{ ...btnStyle, fontSize: 15, padding: "6px 12px" }}
            >
              + Add
            </button>
          </div>
          <div
            style={{
              flex: 1,
              overflowY: "auto"
            }}
          >
            {friends.map((f) => {
              const isSel = selectedFriend?.username === f.username;
              const unread = unreadCountByFriend[f.username] || 0;
              const peerInfo = e2ee?.getPeerKeyInfo(f.username);
              return (
                <div
                  key={f.username}
                  onClick={() => {
                    setSelectedFriend(f);
                    markConversationSeen(f.username);
                  }}
                  style={{
                    padding: 10,
                    borderRadius: 8,
                    cursor: "pointer",
                    background: isSel ? "#e3f2fd" : "transparent",
                    marginBottom: 6,
                    fontSize: 17
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>{f.username}</span>
                    {unread > 0 && (
                      <span
                        style={{
                          background: "#1976d2",
                          color: "white",
                          borderRadius: 999,
                          padding: "2px 8px",
                          fontSize: 14
                        }}
                      >
                        {unread}
                      </span>
                    )}
                  </div>
                  {peerInfo?.changed && (
                    <div style={{ color: "#c62828", fontSize: 14 }}>
                      Warning: identity key changed
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div style={{ borderTop: "1px solid #eee", paddingTop: 10 }}>
            <div style={{ fontSize: 16, marginBottom: 8, fontWeight: 600 }}>
              Pending friend requests
            </div>
            <div style={{ maxHeight: 140, overflowY: "auto", fontSize: 15 }}>
              {friendRequests.length === 0 && <div>None</div>}
              {friendRequests.map((r) => (
                <div key={r.id} style={{ marginBottom: 4 }}>
                  <div>
                    {r.fromUsername} → {r.toUsername} ({r.status})
                  </div>
                  {r.status === "pending" && r.toUsername === me.username && (
                    <div>
                      <button
                        type="button"
                        onClick={() =>
                          handleFriendRequestAction(r.id, "accept")
                        }
                        style={{ ...btnStyle, fontSize: 14, padding: "6px 12px", marginRight: 6 }}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleFriendRequestAction(r.id, "decline")
                        }
                        style={{ ...btnStyle, fontSize: 14, padding: "6px 12px" }}
                      >
                        Decline
                      </button>
                    </div>
                  )}
                  {r.status === "pending" && r.fromUsername === me.username && (
                    <button
                      type="button"
                      onClick={() =>
                        handleFriendRequestAction(r.id, "cancel")
                      }
                      style={{ ...btnStyle, fontSize: 14, padding: "6px 12px" }}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div
          style={{
            flex: 1,
            border: "1px solid #ddd",
            borderRadius: 12,
            padding: 14,
            display: "flex",
            flexDirection: "column",
            background: "#fff",
            boxShadow: "0 2px 12px rgba(0,0,0,0.06)"
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 10
            }}
          >
            <div>
              <strong style={{ fontSize: 20 }}>
                {selectedFriend ? selectedFriend.username : "Select a contact"}
              </strong>
              {selectedFriend && (
                <span style={{ fontSize: 14, marginLeft: 10, color: "#555" }}>
                  Conv ID: {convId || "-"}
                </span>
              )}
            </div>
            <button type="button" onClick={handleLogout} style={{ ...btnStyle, fontSize: 15, padding: "8px 14px" }}>
              Logout
            </button>
          </div>

          <div
            style={{
              flex: 1,
              overflowY: "auto",
              padding: 10,
              border: "1px solid #eee",
              borderRadius: 8,
              marginBottom: 10,
              background: "#fafafa"
            }}
          >
            {msgs.length === 0 && (
              <div style={{ fontSize: 17, color: "#777", textAlign: "center", padding: 24 }}>
                {selectedFriend
                  ? "No messages yet. Say hi!"
                  : "Pick a contact to start chatting."}
              </div>
            )}
            {msgs.map((m) => (
              <div
                key={m.id}
                style={{
                  display: "flex",
                  justifyContent: m.isMine ? "flex-end" : "flex-start",
                  marginBottom: 4
                }}
              >
                <div
                  style={{
                    maxWidth: "75%",
                    padding: 12,
                    borderRadius: 12,
                    background: m.isMine ? "#c8e6c9" : "white",
                    fontSize: 17
                  }}
                >
                  <div>{m.text}</div>
                  <div
                    style={{
                      fontSize: 14,
                      marginTop: 6,
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 8,
                      flexWrap: "wrap"
                    }}
                  >
                    <span>
                      {new Date(m.sentAtMs).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit"
                      })}
                    </span>
                    {m.expiresAtMs && (
                      <span>Expires at {new Date(m.expiresAtMs).toLocaleTimeString()}</span>
                    )}
                    {m.isMine && (
                      <span>{m.status === "DELIVERED" ? "Delivered" : "Sent"}</span>
                    )}
                    {!m.isMine && m.peerFingerprintChanged && (
                      <span style={{ color: "#c62828" }}>Key changed</span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <form
            onSubmit={handleSendMessage}
            style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}
          >
            <select
              value={ttlMs}
              onChange={(e) => setTtlMs(e.target.value)}
              style={{ fontSize: 16, padding: "10px 8px", borderRadius: 6 }}
            >
              {TTL_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <input
              disabled={!selectedFriend}
              placeholder={selectedFriend ? "Type a message..." : "Select a contact first"}
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              style={{ ...inputStyle, flex: 1, minWidth: 0 }}
            />
            <button type="submit" disabled={!selectedFriend} style={btnStyle}>
              Send
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div style={pageWrap}>
      <div style={contentCol}>
        <h1 style={{ margin: "0 0 12px", fontSize: 32, fontWeight: 700 }}>
          COMP3334 Secure IM
        </h1>
        <div style={{ fontSize: 17, color: "#444", marginBottom: 20, maxWidth: 720, marginLeft: "auto", marginRight: "auto" }}>
          End-to-end encrypted 1:1 chat with OTP login, friend requests, timed self-destruct
          messages, and delivery status.
        </div>

        <div style={{ marginBottom: 20, fontSize: 17 }}>
          <strong>Server health:</strong>{" "}
          {error
            ? `Error: ${error}`
            : health
            ? `OK at ${new Date(health.timeMs).toLocaleTimeString()}`
            : "Loading..."}
        </div>

        {me ? renderChat() : renderAuth()}
      </div>
    </div>
  );
}
