import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { openTour, TourHost } from "./Tour";
import { installLabel, useInstallAction } from "./Install";
import {
  clearRecovery,
  markRecovery,
  setGuest,
  setRemember,
  supabase,
} from "./sync";
import { loadPref, savePref } from "./data";
import { createSampleProject } from "./sample";

const trMsg = (m: string) =>
  /Invalid login/i.test(m)
    ? "E-posta ya da şifre hatalı."
    : /not confirmed/i.test(m)
      ? "E-posta henüz doğrulanmamış."
      : /expired|invalid.*(token|otp)|token.*invalid/i.test(m)
        ? "Kod hatalı ya da süresi dolmuş. Yeni kod iste."
        : /already registered|already been registered/i.test(m)
          ? "Bu e-posta zaten kayıtlı. Giriş yap ya da şifreni sıfırla."
          : /Database error saving new user/i.test(m)
            ? "Kayıt oluşturulamadı; kullanıcı adı alınmış olabilir. Başka bir ad dene."
            : /rate limit|too many/i.test(m)
              ? "Çok fazla deneme yapıldı. Birkaç dakika sonra tekrar dene."
              : /Password should be/i.test(m)
                ? "Şifre en az 6 karakter olmalı."
                : /fetch|network/i.test(m)
                  ? "İnternete bağlanılamadı. Giriş için bir kez internet gerekiyor."
                  : m;

function Logo() {
  return (
    <svg width="56" height="56" viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#1f2a37" />
      <path
        d="M32 12c-8 0-14 6-14 14 0 10 14 26 14 26s14-16 14-26c0-8-6-14-14-14z"
        fill="#e8590c"
      />
      <circle cx="32" cy="26" r="5" fill="#fff" />
    </svg>
  );
}

export function Login() {
  const inst = useInstallAction();
  const wasGuest = loadPref<boolean>("wasGuest", false);
  const [mode, setMode] = useState<"giris" | "kayit" | "unuttum" | "kod">(
    () => {
      const m = loadPref<"giris" | "kayit" | null>("loginMode", null);
      savePref("loginMode", null);
      return m ?? "giris";
    },
  );
  const [sampleBusy, setSampleBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [show, setShow] = useState(false);
  const [user, setUser] = useState("");
  const [userOk, setUserOk] = useState<boolean | null>(null);
  const [rem, setRem] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // E-postaya giden 6 haneli kod: kayıt doğrulama ya da şifre sıfırlama
  const [codeFor, setCodeFor] = useState<{
    email: string;
    kind: "signup" | "recovery";
  } | null>(null);
  const [code, setCode] = useState("");
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const t = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(t);
  }, [wait]);
  const toCode = (e: string, kind: "signup" | "recovery", text?: string) => {
    setCodeFor({ email: e, kind });
    setCode("");
    setWait(60);
    setMode("kod");
    setMsg(text ? { ok: true, text } : null);
  };
  const resend = async () => {
    if (!codeFor || wait > 0) return;
    setMsg(null);
    setBusy(true);
    try {
      const { error } =
        codeFor.kind === "signup"
          ? await supabase.auth.resend({ type: "signup", email: codeFor.email })
          : await supabase.auth.resetPasswordForEmail(codeFor.email);
      if (error) throw error;
      setWait(60);
      setMsg({ ok: true, text: "Yeni kod gönderildi." });
    } catch (err) {
      setMsg({
        ok: false,
        text: trMsg(err instanceof Error ? err.message : String(err)),
      });
    } finally {
      setBusy(false);
    }
  };
  const verify = async () => {
    if (!codeFor) return;
    const t = code.replace(/\D/g, "");
    if (t.length < 6)
      return setMsg({ ok: false, text: "E-postadaki 6 haneli kodu yaz." });
    setMsg(null);
    setBusy(true);
    try {
      setRemember(rem);
      if (codeFor.kind === "recovery") markRecovery();
      const { error } = await supabase.auth.verifyOtp({
        email: codeFor.email,
        token: t,
        type: codeFor.kind === "signup" ? "signup" : "recovery",
      });
      if (error) throw error;
    } catch (err) {
      if (codeFor.kind === "recovery") clearRecovery();
      setMsg({
        ok: false,
        text: trMsg(err instanceof Error ? err.message : String(err)),
      });
    } finally {
      setBusy(false);
    }
  };

  // Kullanıcı adı boş mu? (yazmayı bırakınca kontrol et)
  useEffect(() => {
    const u = user.trim().replace(/^@/, "");
    if (mode !== "kayit" || u.length < 3) return setUserOk(null);
    const t = window.setTimeout(async () => {
      const { data, error } = await supabase.rpc("username_available", {
        p_username: u,
      });
      setUserOk(error ? null : Boolean(data));
    }, 400);
    return () => window.clearTimeout(t);
  }, [user, mode]);

  const submit = async () => {
    setMsg(null);
    const e = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(e))
      return setMsg({ ok: false, text: "Geçerli bir e-posta yaz." });
    if (mode !== "unuttum" && pass.length < 6)
      return setMsg({ ok: false, text: "Şifre en az 6 karakter olmalı." });
    const u = user.trim().replace(/^@/, "").toLocaleLowerCase("tr");
    if (mode === "kayit" && !/^[a-z0-9_.]{3,30}$/.test(u))
      return setMsg({
        ok: false,
        text: "Kullanıcı adı 3–30 karakter olmalı; sadece harf (Türkçe karakter olmadan), rakam, _ ve . kullan.",
      });
    if (mode === "kayit" && userOk === false)
      return setMsg({ ok: false, text: "Bu kullanıcı adı alınmış." });
    setBusy(true);
    try {
      setRemember(rem);
      const back = location.origin + location.pathname;
      if (mode === "giris") {
        const { error } = await supabase.auth.signInWithPassword({
          email: e,
          password: pass,
        });
        if (error && /not confirmed/i.test(error.message)) {
          // kayıt olmuş ama kodu girmemiş: yeni kod gönder, kod ekranına geç
          await supabase.auth.resend({ type: "signup", email: e });
          return toCode(
            e,
            "signup",
            "E-postan henüz doğrulanmamış. Yeni bir kod gönderdik.",
          );
        }
        if (error) throw error;
      } else if (mode === "kayit") {
        const { data, error } = await supabase.auth.signUp({
          email: e,
          password: pass,
          options: { data: { username: u }, emailRedirectTo: back },
        });
        if (error) throw error;
        // Supabase, kayıtlı bir adrese tekrar kayıt denenince hata vermez, boş kimlikli kullanıcı döner
        if (data.user && data.user.identities?.length === 0)
          throw new Error("already registered");
        if (!data.session) toCode(e, "signup");
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(e, {
          redirectTo: back,
        });
        if (error) throw error;
        toCode(e, "recovery");
      }
    } catch (err) {
      setMsg({
        ok: false,
        text: trMsg(err instanceof Error ? err.message : String(err)),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card" data-testid="login">
        <div className="login-brand">
          <Logo />
          <div>
            <h1>ŞantiyePin</h1>
            <p className="muted">Eksik takip · test · kalite</p>
          </div>
        </div>
        {mode === "kod" && codeFor && (
          <form
            className="add-form"
            onSubmit={(ev) => {
              ev.preventDefault();
              void verify();
            }}
            data-testid="code-form"
          >
            <h2 className="login-h2">
              {codeFor.kind === "signup"
                ? "E-postanı doğrula"
                : "Şifre sıfırlama kodu"}
            </h2>
            <p className="small-text">
              <b>{codeFor.email}</b> adresine 6 haneli bir kod gönderdik.
              Gelmediyse gereksiz (spam) klasörüne de bak.
            </p>
            <input
              className="code-input"
              value={code}
              onChange={(e) =>
                setCode(e.target.value.replace(/\D/g, "").slice(0, 10))
              }
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="••••••"
              aria-label="Doğrulama kodu"
              autoFocus
              data-testid="code-input"
            />
            {msg && (
              <div className={msg.ok ? "ok-text" : "err-text"}>{msg.text}</div>
            )}
            <button
              className="btn primary"
              type="submit"
              disabled={busy}
              data-testid="code-submit"
            >
              {busy
                ? "Bekle…"
                : codeFor.kind === "signup"
                  ? "Doğrula ve giriş yap"
                  : "Devam et"}
            </button>
            <div className="code-links">
              <button
                type="button"
                className="link-btn"
                onClick={() => (
                  setMode(codeFor.kind === "signup" ? "kayit" : "unuttum"),
                  setMsg(null)
                )}
              >
                ← Geri
              </button>
              <button
                type="button"
                className="link-btn"
                disabled={wait > 0 || busy}
                onClick={() => void resend()}
                data-testid="code-resend"
              >
                {wait > 0 ? `Yeni kod (${wait} sn)` : "Yeni kod gönder"}
              </button>
            </div>
          </form>
        )}
        {mode !== "unuttum" && mode !== "kod" && (
          <div className="seg login-tabs" role="tablist">
            <button
              role="tab"
              aria-selected={mode === "giris"}
              className={`seg-btn${mode === "giris" ? " on dark" : ""}`}
              onClick={() => (setMode("giris"), setMsg(null))}
            >
              Giriş yap
            </button>
            <button
              role="tab"
              aria-selected={mode === "kayit"}
              className={`seg-btn${mode === "kayit" ? " on dark" : ""}`}
              onClick={() => (setMode("kayit"), setMsg(null))}
              data-testid="tab-signup"
            >
              Hesap oluştur
            </button>
          </div>
        )}
        {mode === "unuttum" && <h2 className="login-h2">Şifremi unuttum</h2>}
        {mode !== "kod" && (
          <form
            className="add-form"
            onSubmit={(ev) => {
              ev.preventDefault();
              void submit();
            }}
          >
            <label className="field">
              E-posta
              <input
                type="email"
                autoComplete="email"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                data-testid="login-email"
              />
            </label>
            {mode === "kayit" && (
              <label className="field">
                Kullanıcı adı (başkaları seni bununla bulur)
                <div className="prefix-input">
                  <span>@</span>
                  <input
                    value={user}
                    onChange={(e) => setUser(e.target.value)}
                    autoCapitalize="none"
                    autoCorrect="off"
                    placeholder="alp_sef"
                    data-testid="login-user"
                  />
                </div>
                {userOk === true && (
                  <small className="ok-text">Kullanılabilir</small>
                )}
                {userOk === false && (
                  <small className="err-text">Bu ad alınmış</small>
                )}
              </label>
            )}
            {mode !== "unuttum" && (
              <label className="field">
                Şifre
                <div className="prefix-input">
                  <input
                    type={show ? "text" : "password"}
                    autoComplete={
                      mode === "giris" ? "current-password" : "new-password"
                    }
                    value={pass}
                    onChange={(e) => setPass(e.target.value)}
                    data-testid="login-pass"
                  />
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => setShow((v) => !v)}
                  >
                    {show ? "Gizle" : "Göster"}
                  </button>
                </div>
              </label>
            )}
            {mode !== "unuttum" && (
              <label className="check-line">
                <input
                  type="checkbox"
                  checked={rem}
                  onChange={(e) => setRem(e.target.checked)}
                />{" "}
                Beni hatırla (bu cihazda oturum açık kalsın)
              </label>
            )}
            {msg && (
              <div className={msg.ok ? "ok-text" : "err-text"}>{msg.text}</div>
            )}
            <button
              className="btn primary"
              type="submit"
              disabled={busy}
              data-testid="login-submit"
            >
              {busy
                ? "Bekle…"
                : mode === "giris"
                  ? "Giriş yap"
                  : mode === "kayit"
                    ? "Hesap oluştur"
                    : "Kod gönder"}
            </button>
            {mode === "giris" && (
              <button
                type="button"
                className="link-btn"
                onClick={() => (setMode("unuttum"), setMsg(null))}
              >
                Şifremi unuttum
              </button>
            )}
            {mode === "unuttum" && (
              <button
                type="button"
                className="link-btn"
                onClick={() => (setMode("giris"), setMsg(null))}
              >
                ← Girişe dön
              </button>
            )}
          </form>
        )}
        {!navigator.onLine && (
          <p className="muted small-text">
            Şu an çevrimdışısın. İlk giriş için internet gerekir; sonra uygulama
            internetsiz de açılır.
          </p>
        )}
        {mode === 'kod' ? null : wasGuest ? (
          <div className="login-guest">
            <p className="small-text muted">
              Misafir olarak girdiğin veriler bu cihazda duruyor. Hesap açınca
              ya da giriş yapınca hepsi hesabına taşınır.
            </p>
            <button
              className="link-btn"
              onClick={() => setGuest(true)}
              data-testid="guest-back"
            >
              ← Misafir olarak devam et
            </button>
          </div>
        ) : (
          <div className="login-guest">
            <div className="or-line">
              <span>ya da</span>
            </div>
            <button
              className="btn wide"
              onClick={() => setGuest(true)}
              data-testid="guest-start"
            >
              Hesapsız dene
            </button>
            <button
              className="link-btn"
              disabled={sampleBusy}
              onClick={async () => {
                setSampleBusy(true);
                const id = await createSampleProject();
                savePref("project", id);
                setGuest(true);
              }}
              data-testid="guest-sample"
            >
              {sampleBusy
                ? "Örnek proje hazırlanıyor…"
                : "Örnek projeyle dene →"}
            </button>
            <p className="small-text muted">
              Hesapsız denerken veriler yalnızca bu cihazda tutulur. Sonra hesap
              açarsan hiçbiri kaybolmaz.
            </p>
          </div>
        )}
        <div className="login-extras">
          <button
            type="button"
            className="tour-link"
            onClick={openTour}
            data-testid="tour-login"
          >
            <Icon name="play" size={18} /> Nasıl çalışır?{" "}
            <span className="muted">1 dk</span>
          </button>
          {inst.mode && (
            <button
              type="button"
              className="tour-link"
              onClick={() => void inst.run()}
              data-testid="install-login"
            >
              <Icon name="download" size={18} /> {installLabel}
            </button>
          )}
        </div>
        {inst.ui}
      </div>
      <TourHost />
    </div>
  );
}

export function NewPassword() {
  const [pass, setPass] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <div className="login-page">
      <div className="login-card">
        <h2 className="login-h2">Yeni şifre belirle</h2>
        <input
          type="password"
          autoComplete="new-password"
          value={pass}
          onChange={(e) => setPass(e.target.value)}
          placeholder="En az 6 karakter"
          aria-label="Yeni şifre"
        />
        {msg && (
          <div className={msg.ok ? "ok-text" : "err-text"}>{msg.text}</div>
        )}
        <button
          className="btn primary"
          onClick={async () => {
            if (pass.length < 6)
              return setMsg({
                ok: false,
                text: "Şifre en az 6 karakter olmalı.",
              });
            const { error } = await supabase.auth.updateUser({
              password: pass,
            });
            if (error) return setMsg({ ok: false, text: trMsg(error.message) });
            clearRecovery();
            location.hash = "#/";
          }}
        >
          Kaydet
        </button>
      </div>
    </div>
  );
}
