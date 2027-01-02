import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Image, Platform, Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useFonts } from "expo-font";
import { FontFamily, useAppFont, Text, TextInput } from "@/components/Typography";
import { ScreenKeyboardAvoidingView } from "@/components/ScreenKeyboardAvoidingView";
import { Redirect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStore, type CodeSent } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { T } from "@/components/ui";
import { useGlass } from "@/components/p2p/glass";

const PASSWORD_MIN = 8;
/** Names are letters and spaces only (the server checks this too). */
const cleanName = (v: string) => v.replace(/[0-9!@#$%^&*()_+=[\]{};:"\\|,.<>/?~`'-]/g, "").replace(/\s{2,}/g, " ");

type Step = "email" | "password" | "signup" | "code" | "forgot" | "reset";

function IrisMark() {
  const bubble = { width: 60, height: 60, borderRadius: 30 };
  return (
    <View style={{ width: 80, height: 80, marginBottom: 12 }}>
      <View style={{ ...bubble, borderBottomLeftRadius: 3, backgroundColor: "#686eef", backgroundImage: "linear-gradient(145deg, #9daaff, #646ef2 48%, #3944ac)", transform: [{ rotate: "-9deg" }] }} />
      <View style={{ ...bubble, position: "absolute", bottom: 2, right: 1, borderBottomRightRadius: 3, backgroundColor: "#9fbaff", backgroundImage: "linear-gradient(170deg, #d7d2ff, #93a2ff 55%, #87e5ff)", borderWidth: 1, borderColor: "#ffffff77", transform: [{ rotate: "9deg" }], overflow: "hidden" }}>
        <View style={{ ...bubble, top: -16, left: -22, backgroundColor: "#e1e4ff" }} />
      </View>
    </View>
  );
}

// Keep the reflection at the edges so it doesn't wash out the centre colour.
function glassFinish(dark: boolean, tint: "neutral" | "email" | "action") {
  const base = {
    neutral: dark ? "#262933e6" : "#f4f7ffcc",
    email: dark ? "#364370" : "#c4d2ff",
    action: dark ? "#394a79" : "#c3d0ff",
  }[tint];
  const top = {
    neutral: dark ? "#313440" : "#ffffff",
    email: dark ? "#343359" : "#e9e7fb",
    action: dark ? "#5f74cc" : "#8d98ff",
  }[tint];
  const reflection = dark
    ? "linear-gradient(180deg, #ffffff32, #ffffff00 9%, #ffffff00 88%, #b6d6ff29)"
    : "linear-gradient(180deg, #ffffff7a, #ffffff00 9%, #ffffff00 90%, #ffffff63)";
  const layers = [reflection];
  if (tint !== "neutral") {
    const glow = dark ? "#50b6da66" : "#a6f4ffdb";
    layers.push(`radial-gradient(ellipse at 48% 100%, ${glow}, transparent 69%)`);
  }
  layers.push(`linear-gradient(176deg, ${top} 8%, ${base} 94%)`);
  return {
    backgroundColor: base,
    backgroundImage: layers.join(", "),
    boxShadow: tint === "action" ? undefined : dark ? "0 3px 8px #00000032" : "0 3px 8px #39498916",
  };
}

function RecoveryAction({ title, onPress, disabled }: { title: string; onPress: () => void; disabled: boolean }) {
  const { dark } = useTheme();
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={({ pressed }) => ({ marginTop: 12, padding: dark ? 3 : 4, borderRadius: 32, borderWidth: 1,
        borderColor: dark ? "#484a52" : "#ffffff", backgroundColor: dark ? "#32343c" : "#ffffff",
        boxShadow: dark ? "0 2px 5px #00000033" : "0 2px 7px #39498918",
        opacity: pressed ? 0.72 : disabled ? 0.89 : 1 })}>
      <View style={{ minHeight: 52, borderRadius: 28, justifyContent: "center", alignItems: "center",
        ...glassFinish(dark, "action") }}>
        <Text style={{ color: dark ? "#f6f8ff" : "#131726", fontSize: 16, fontWeight: "600" }}>{title}</Text>
      </View>
    </Pressable>
  );
}

function irisGlass(dark: boolean, surface: "panel" | "email" | "button") {
  const edge = dark ? "#ffffff22" : "#ffffffdf";
  const glow = dark ? "#396883" : "#b1f3ff";
  const haze = dark ? "#374975" : "#c2d1ff";
  const wash = dark ? "#333355" : "#e9e7fa";
  const saturated = dark ? "#6275cf" : "#8b94fd";
  const button = surface === "button";
  return {
    backgroundColor: surface === "panel" ? (dark ? "#272a34" : "#ffffff") : haze,
    backgroundImage: surface === "panel" ? undefined : button
      ? `radial-gradient(ellipse at 48% 118%, ${glow}, transparent 62%), linear-gradient(174deg, ${saturated}, ${haze} 93%)`
      : `radial-gradient(ellipse at 54% 116%, ${glow}, transparent 60%), linear-gradient(172deg, ${wash}, ${haze} 85%)`,
    // Keep the gradient from tinting the top rim on Android.
    borderColor: dark && surface === "email" ? "#494d65" : edge,
    ...(dark && button ? { borderTopColor: "#7180bb", borderBottomColor: "#657695" } : {}),
    borderWidth: 1,
    boxShadow: button
      ? `inset 0 -2px 5px ${dark ? "#ffffff38" : "#ffffff4d"}, 0 0 0 3px ${dark ? "#34363dcc" : "#ffffff65"}, 0 0 0 4px ${edge}, 0 2px 9px ${dark ? "#424b9821" : "#424b9816"}`
      : dark ? "0 2px 4px #0001" : "0 1px 2px #17275508, 0 3px 10px #27387903",
  };
}

function IrisAction({ title, onPress, disabled }: { title: string; onPress: () => void; disabled: boolean }) {
  const { dark } = useTheme();
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={({ pressed }) => ({
        ...irisGlass(dark, "button"), minHeight: 49, marginHorizontal: 4, marginTop: 14,
        paddingVertical: 12, borderRadius: 32, alignItems: "center", justifyContent: "center",
        opacity: pressed ? 0.72 : disabled && !dark ? 0.89 : 1,
      })}>
      <Text style={{ opacity: disabled && dark ? 0.9 : 1, color: dark ? "#f5f6fd" : "#13151b", fontSize: 16, letterSpacing: -0.38, fontWeight: "600" }}>{title}</Text>
    </Pressable>
  );
}

export default function Login() {
  const defaultFont = useAppFont();
  const [fontLoaded] = useFonts({ IrisDM: require("../../assets/fonts/IrisDM.ttf") });
  const { c, dark, toggle } = useTheme();
  const g = useGlass();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const compact = width < 370;
  const { server, checkEmail, login, signup, verifyEmail, resendCode, requestReset, resetPassword, token, state } = useStore();
  const srv = server;
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const emailInput = useRef<ComponentRef<typeof TextInput>>(null);
  const passwordInput = useRef<ComponentRef<typeof TextInput>>(null);
  const [resetEmail, setResetEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [sent, setSent] = useState<(CodeSent & { at: number }) | null>(null); // last code we emailed
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const recordCode = (s: CodeSent) => {
    const at = Date.now();
    setNow(at);
    setSent({ ...s, at });
  };
  const askCode = (s: CodeSent) => { recordCode(s); setCode(""); setStep("code"); setErr(""); setPassword(""); };
  useEffect(() => { // ticks for the "Resend in 42s" countdown
    if (step !== "code" && step !== "reset") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [step]);

  if (token && state) return <Redirect href="/" />;

  const go = (s: Step) => { setStep(s); setErr(""); setPassword(""); setCode(""); setShow(false); setNote(""); };

  const openSignup = () => {
    // An address on the password step already belongs to an existing account.
    setSignupEmail(step === "password" ? "" : email.trim());
    setName("");
    go("signup");
  };

  const next = async () => {
    if (busy) return;
    setBusy(true); setErr(""); setNote("");
    try {
      if (await checkEmail(srv, email)) go("password");
      else openSignup();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  const signIn = async (em = email, pw = password) => {
    setErr("");
    try { await login(srv, em, pw); } catch (e) {
      const ex = e as Error & { unverified?: CodeSent };
      if (ex.unverified) { setEmail(ex.unverified.email || em); askCode(ex.unverified); setNote(""); return; }
      setErr(ex.message);
    }
  };
  const create = async () => {
    if (busy) return;
    setErr("");
    const n = name.trim();
    const address = signupEmail.trim();
    if (n.length < 2) return setErr("Enter your name (letters only, at least 2)");
    if (!address) return setErr("Enter your email address");
    if (password.length < PASSWORD_MIN) return setErr(`Password must be at least ${PASSWORD_MIN} characters`);
    setBusy(true);
    try {
      const s = await signup(srv, n, address, password);
      if (s) {
        setEmail(s.email || address);
        askCode(s);
      }
    } catch (e) {
      const ex = e as Error & { status?: number };
      if (ex.status === 409) { setEmail(address); go("password"); setNote("You already have an account — enter your password."); return; }
      setErr(ex.message);
    } finally { setBusy(false); }
  };

  const confirm = async (v = code) => {
    if (v.length !== 6 || busy) return;
    setErr(""); setBusy(true);
    try { await verifyEmail(srv, email, v); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const wait = sent ? Math.max(0, Math.ceil((sent.at + sent.retryIn - now) / 1000)) : 0;
  const forgot = async () => {
    if (busy) return;
    const address = (step === "forgot" ? resetEmail : email).trim().toLowerCase();
    if (!address) return setErr("Enter your sign-in email to get a reset code.");
    setBusy(true); setErr("");
    try {
      await requestReset(srv, address);
      setEmail(address);
      go("reset"); recordCode({ email: address, retryIn: 60_000 });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const finishReset = async () => {
    if (busy || code.length !== 6 || password.length < PASSWORD_MIN) return;
    setBusy(true); setErr("");
    try {
      await resetPassword(srv, email, code, password);
      go("password"); setSent(null); setNote("Password changed. Sign in again on each device.");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const resend = async () => {
    setErr("");
    try { const s = await resendCode(srv, email); recordCode(s); setNote("We sent a new code."); } catch (e) { setErr((e as Error).message); }
  };

  const signingUp = step === "signup";
  const verifying = step === "code";
  const registration = signingUp || verifying;
  const changeEmail = () => { go("email"); setSent(null); };
  const recovering = step === "forgot";
  const resetting = step === "reset";
  const recoveryScreen = recovering || resetting;
  const ink = !recoveryScreen ? (dark ? "#f5f6fd" : "#13151b") : dark ? "#f6f7ff" : "#14151b";
  const muted = !recoveryScreen ? (dark ? "#b6baca" : "#606572") : dark ? "#c2c6d4" : "#555c69";
  const accent = !recoveryScreen ? (dark ? "#c1caff" : "#4555ac") : dark ? "#c6ceff" : "#434f98";
  const fieldIcon = { width: 19, height: 19, tintColor: accent };
  const field = {
    flexDirection: "row", alignItems: "center", minHeight: recoveryScreen ? 59 : 55, paddingHorizontal: 14,
    borderRadius: 17, borderWidth: 1, borderColor: dark ? "#50525c" : "#ffffff",
    ...(recoveryScreen ? glassFinish(dark, "neutral") : irisGlass(dark, "panel")),
  } as const;
  const input = { flex: 1, minWidth: 0, color: ink, fontSize: recoveryScreen ? 17 : 16, letterSpacing: recoveryScreen ? undefined : -0.27, paddingVertical: recoveryScreen ? 14 : 11, paddingHorizontal: 0 } as const;
  const label = {
    color: ink, marginLeft: 5, marginBottom: 8,
    ...(recoveryScreen ? { fontSize: 16 } : { fontSize: 15, lineHeight: 20, letterSpacing: -0.35, fontWeight: "500" as const }),
  } as const;
  const backToSignIn = () => go("password");
  // Keep one native input for paste, autofill and screen readers.
  const codeField = (
    <View style={{ marginTop: 10, marginBottom: resetting ? 4 : 13 }}>
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        aria-hidden style={{ flexDirection: "row", gap: resetting ? 7 : 8 }}>
        {Array.from({ length: 6 }, (_, index) => (
          <View key={index} style={{ ...field, flex: 1, minHeight: resetting ? 62 : 58, paddingHorizontal: 0,
            justifyContent: "center", borderColor: index === code.length ? (dark ? "#92949e" : "#bbc0ce") : field.borderColor }}>
            <Text style={{ color: ink, fontSize: resetting ? 26 : 25 }}>{code[index]}</Text>
          </View>
        ))}
      </View>
      <TextInput accessibilityLabel={resetting ? "Reset code" : "Six-digit verification code"} value={code}
        onChangeText={v => { const d = v.replace(/\D/g, "").slice(0, 6); setCode(d); setErr(""); if (verifying && d.length === 6) confirm(d); }}
        keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode"
        maxLength={6} autoFocus={verifying} caretHidden
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0.01, color: "transparent" }} />
    </View>
  );
  const emailField = (
    <View>
      <Text style={label}>Email</Text>
      <View style={signingUp ? field : { ...field, ...(recovering ? glassFinish(dark, "email") : irisGlass(dark, "email")) }}>
        {step === "email" || signingUp || recovering ? (
          <TextInput ref={emailInput} accessibilityLabel="Email" style={input} value={signingUp ? signupEmail : recovering ? resetEmail : email}
            editable={!busy}
            onChangeText={v => {
              setErr("");
              if (signingUp) setSignupEmail(v);
              else if (recovering) setResetEmail(v);
              else setEmail(v);
            }}
            autoCapitalize="none" autoComplete="email" keyboardType="email-address"
            placeholder="you@example.in" placeholderTextColor={muted}
            onSubmitEditing={signingUp ? () => passwordInput.current?.focus() : recovering ? forgot : next} returnKeyType={recovering ? "send" : "next"} />
        ) : (
          <Pressable accessibilityRole="button" accessibilityLabel={"Change email, " + email} onPress={() => go("email")} style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" }}>
            <Text numberOfLines={1} style={input}>{email.trim()}</Text>
            <Text style={{ color: accent, marginHorizontal: 8, fontSize: 13 }}>Change</Text>
          </Pressable>
        )}
        {recovering
          ? <Ionicons name="mail-outline" size={20} color={accent} />
          : <Image accessible={false} source={require("../../assets/iris-mail.png")} style={fieldIcon} />}
      </View>
    </View>
  );

  const veil = dark ? "#3337459c" : "#ffffff65";
  const logoSize = registration ? 56 : 84;
  // Keep the registration header anchored when validation or resend messages appear.
  const registrationTitle = { fontSize: compact ? 31 : 34, letterSpacing: -1.8 };
  const registrationHint = {
    color: muted, fontSize: 12, lineHeight: 16, letterSpacing: -0.2, textAlign: "center",
    marginTop: "auto", paddingTop: 20, maxWidth: 248, alignSelf: "center",
  } as const;
  const toolbarTop = insets.top + (registration ? 16 : 12);
  const bottomSpace = registration ? 16 : compact ? 24 : recoveryScreen ? 50 : step === "email" ? 256 : 108;
  return (
    <FontFamily.Provider value={fontLoaded && !recoveryScreen ? "IrisDM" : defaultFont}>
    <ScreenKeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{
      flex: 1,
      backgroundColor: !recoveryScreen ? (dark ? "#171920" : "#f1f2f6") : dark ? "#0D0E14" : "#f0f1f5",
      backgroundImage: !recoveryScreen
        ? `linear-gradient(180deg, ${veil}, transparent 25%, transparent 90%, ${veil})`
        : dark
        ? [
            `radial-gradient(ellipse at 50% 14%, #6159ed52, transparent 38%)`,
            "radial-gradient(ellipse at 50% 100%, #5149dd36, transparent 34%)",
          ].join(", ")
        : "linear-gradient(180deg, #f8f9fc, #f0f1f5 25%, #f0f1f5 90%, #f8f9fc)",
    }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Switch appearance" onPress={toggle} hitSlop={10} style={{ position: "absolute", zIndex: 10, top: toolbarTop, right: 16, width: 40, height: 40, borderRadius: 20, backgroundColor: dark && !recoveryScreen ? "#ffffff0a" : g.field, alignItems: "center", justifyContent: "center" }}>
        <Ionicons name={dark ? "sunny-outline" : "moon-outline"} size={20} color={ink} />
      </Pressable>
      {(signingUp || verifying || recoveryScreen) && (
        <Pressable accessibilityRole="button" accessibilityLabel={resetting ? "Back to sign in" : recovering ? "Back" : "Back to email"}
          disabled={busy} onPress={recoveryScreen ? backToSignIn : verifying ? changeEmail : () => go("email")}
          style={{ position: "absolute", zIndex: 10, top: toolbarTop, left: 14, width: 40, height: 40, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="chevron-back" size={22} color={ink} />
        </Pressable>
      )}
      <ScrollView key={step} style={{ marginTop: insets.top + 58 }} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1, width: "100%", maxWidth: 410, alignSelf: "center",
          justifyContent: recoveryScreen || registration ? "flex-start" : "center",
          paddingHorizontal: compact ? 18 : 28, paddingTop: recoveryScreen ? 28 : registration ? 1 : 6,
          paddingBottom: insets.bottom + bottomSpace,
        }}>
        <View style={{ alignItems: "center", marginBottom: recoveryScreen ? 39 : 37, gap: recoveryScreen ? 9 : 6 }}>
          {recoveryScreen ? (
            <View style={{ width: 80, height: 80, marginTop: -14, marginBottom: -1, transform: [{ scale: 0.65 }] }}>
              <IrisMark />
            </View>
          ) : (
            <Image source={require("../../assets/iris-mark.png")} accessible={false} resizeMode="contain"
              style={{ width: logoSize, height: logoSize, marginBottom: registration ? 7 : 5 }} />
          )}
          {verifying || recoveryScreen ? (
            <>
              <Text style={{ color: ink, ...(verifying ? registrationTitle : { fontSize: compact ? 31 : 36, letterSpacing: -1.9 }), fontWeight: "700", textAlign: "center" }}>{resetting ? "Reset password" : recovering ? "Forgot password?" : "Check your email"}</Text>
              <Text style={{ color: muted, fontSize: verifying ? 16 : 17, lineHeight: verifying ? 24 : 25, textAlign: "center", maxWidth: 308 }}>
                {resetting ? "Enter the code from your email, then choose a password." : recovering ? "Use your sign-in email to get a reset code." : "Enter the six-digit code sent to\n" + email.trim()}
              </Text>
            </>
          ) : (
            <>
              <Text style={{ color: ink, textAlign: "center", fontWeight: "700", ...(signingUp ? registrationTitle : { fontSize: 39, letterSpacing: -2.4 }) }}>{signingUp ? "Create account" : "PingPingMe"}</Text>
              <Text style={{ textAlign: "center", color: muted, fontSize: 16, lineHeight: 24 }}>{signingUp ? "Start with your name and email." : "Sign in to your account"}</Text>
            </>
          )}
        </View>
        <View style={{ flexGrow: registration ? 1 : 0, gap: signingUp ? 12 : recoveryScreen ? 19 : 17 }}>
          {step === "email" ? (
            <>
              {emailField}
              {!!err && <Text style={{ color: c.danger, fontSize: 13.5 }}>{err}</Text>}
              <IrisAction title="Continue" onPress={next} disabled={!email.trim() || busy} />
              <Pressable accessibilityRole="button" onPress={openSignup} disabled={busy} hitSlop={8}>
                <Text style={{ color: accent, fontSize: 16, textAlign: "center", fontWeight: "600", letterSpacing: -0.45, marginTop: 10 }}>Create an account</Text>
              </Pressable>
            </>
          ) : recovering ? (
            <>
              {emailField}
              {!!err && <Text accessibilityRole="alert" style={{ color: c.danger }}>{err}</Text>}
              <View style={{ marginTop: 9 }}>
                <RecoveryAction title={busy ? "Sending…" : "Send reset code"} onPress={forgot} disabled={busy || !resetEmail.trim()} />
              </View>
              <Pressable accessibilityRole="button" onPress={backToSignIn} disabled={busy} hitSlop={8}>
                <Text style={{ color: accent, fontSize: 16, textAlign: "center", fontWeight: "500", marginTop: 6 }}>Back to sign in</Text>
              </Pressable>
            </>
          ) : resetting ? (
            <>
              {codeField}
              <View>
                <Text style={label}>New password</Text>
                <View style={field}>
                  <TextInput accessibilityLabel="New password" style={input} value={password}
                    placeholder={"At least " + PASSWORD_MIN + " characters"} placeholderTextColor={muted}
                    secureTextEntry={!show} autoComplete="new-password" autoCapitalize="none" autoCorrect={false}
                    onChangeText={v => { setPassword(v); setErr(""); }} onSubmitEditing={finishReset} />
                  <Pressable accessibilityRole="button" accessibilityLabel={show ? "Hide password" : "Show password"}
                    onPress={() => setShow(x => !x)} hitSlop={12}>
                    <Ionicons name={show ? "eye-off-outline" : "eye-outline"} size={20} color={accent} />
                  </Pressable>
                </View>
              </View>
              {!!err && <Text accessibilityRole="alert" style={{ color: c.danger }}>{err}</Text>}
              <View style={{ marginTop: 8 }}>
                <RecoveryAction title="Reset password" onPress={finishReset} disabled={busy || password.length < PASSWORD_MIN || code.length !== 6} />
              </View>
              <Pressable accessibilityRole="button" onPress={forgot} disabled={busy || wait > 0} hitSlop={8}>
                <Text style={{ color: wait || busy ? muted : accent, textAlign: "center", fontSize: 16, fontWeight: "500", marginTop: 6 }}>
                  {wait ? "Resend in " + wait + "s" : "Resend code"}
                </Text>
              </Pressable>
              <Text style={{ color: muted, textAlign: "center", fontSize: 13, lineHeight: 19, marginTop: 24 }}>
                Check {email} and your spam folder. The code expires in 15 minutes.
              </Text>
            </>
          ) : verifying ? (
            <>
              {codeField}
              {process.env.EXPO_PUBLIC_APP_ENV !== "production" && !!sent?.devCode && <T muted size={12}>Testing: the server has no email set up, so here is the code — {sent.devCode}</T>}
              {!!note && <T size={13.5} color={c.accentStrong}>{note}</T>}
              {!!err && <Text style={{ color: c.danger, fontSize: 13.5 }}>{err}</Text>}
              <Pressable accessibilityRole="button" onPress={resend} disabled={wait > 0} hitSlop={8} style={{ marginBottom: 4 }}>
                <Text style={{ color: wait > 0 ? muted : accent, textAlign: "center", fontSize: 15, fontWeight: "600", letterSpacing: -0.35 }}>
                  {wait > 0 ? "Resend in " + wait + "s" : "Resend code"}
                </Text>
              </Pressable>
              <IrisAction title={busy ? "Checking…" : "Verify email"} onPress={() => confirm()} disabled={code.length !== 6 || busy} />
              <Pressable accessibilityRole="button" onPress={changeEmail} hitSlop={8}>
                <Text style={{ color: accent, fontSize: 16, fontWeight: "600", letterSpacing: -0.45, textAlign: "center", marginTop: 10 }}>Use a different email</Text>
              </Pressable>
              <Text style={registrationHint}>
                Can’t find it? Check spam or promotions. The code works for 15 minutes.
              </Text>
            </>
          ) : (
            <>
              {signingUp && (
                <View>
                  <Text style={label}>Full name</Text>
                  <View style={{ ...field, minHeight: 50 }}>
                    <TextInput accessibilityLabel="Full name" accessibilityHint="Letters and spaces only" style={input}
                      value={name} editable={!busy} onChangeText={v => { setName(cleanName(v)); setErr(""); }}
                      returnKeyType="next" onSubmitEditing={() => emailInput.current?.focus()}
                      autoCapitalize="words" autoComplete="name" placeholder="e.g. Ravi Shah" placeholderTextColor={muted} maxLength={60} />
                  </View>
                </View>
              )}
              {emailField}
              {!!note && <T size={13.5} color={c.accentStrong}>{note}</T>}
              <View style={signingUp ? { marginTop: 5 } : undefined}>
                <Text style={label}>Password</Text>
                <View style={field}>
                  <TextInput ref={passwordInput} style={input} accessibilityLabel="Password" value={password} editable={!busy} onChangeText={v => { setPassword(v); setErr(""); }}
                    autoCapitalize="none" autoCorrect={false} secureTextEntry={!show} placeholder="••••••••" placeholderTextColor={muted} autoComplete={signingUp ? "new-password" : "current-password"}
                    accessibilityHint={signingUp ? "At least " + PASSWORD_MIN + " characters" : undefined}
                    onSubmitEditing={() => signingUp ? create() : signIn()} />
                  <Pressable accessibilityRole="button" accessibilityLabel={show ? "Hide password" : "Show password"} onPress={() => setShow(x => !x)} hitSlop={12}>
                    {show
                      ? <Ionicons name="eye-off-outline" size={19} color={accent} />
                      : <Image accessible={false} source={require("../../assets/iris-eye.png")} style={fieldIcon} />}
                  </Pressable>
                </View>
              </View>
              {!signingUp && (
                <Pressable accessibilityRole="button" style={{ alignSelf: "flex-end" }} onPress={() => { setResetEmail(email.trim()); go("forgot"); }} disabled={busy} hitSlop={7}>
                  <Text style={{ color: muted, fontSize: 15, letterSpacing: -0.25, marginRight: 2 }}>Forgot password?</Text>
                </Pressable>
              )}
              {!!err && <Text style={{ color: c.danger }}>{err}</Text>}
              {signingUp ? (
                <View style={{ marginTop: 15 }}>
                  <IrisAction title={busy ? "Creating account…" : "Create account"} onPress={create} disabled={busy} />
                </View>
              ) : <IrisAction title="Sign in" onPress={() => signIn()} disabled={!password || busy} />}
              <Pressable accessibilityRole="button" onPress={signingUp ? () => go("email") : openSignup} disabled={busy} hitSlop={8}>
                <Text style={{ color: accent, fontSize: 16, textAlign: "center", fontWeight: "600", letterSpacing: -0.45, marginTop: signingUp ? 15 : 10 }}>
                  {signingUp ? "Already a member? Sign in" : "Create an account"}
                </Text>
              </Pressable>
              {signingUp && (
                <Text style={registrationHint}>
                  You can buy on the P2P market straight away. Selling unlocks after verification is complete.
                </Text>
              )}
            </>
          )}
        </View>
      </ScrollView>
    </ScreenKeyboardAvoidingView>
    </FontFamily.Provider>
  );
}
