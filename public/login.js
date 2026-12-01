const loginForm = document.getElementById("login-form");
const registerForm = document.getElementById("register-form");
const loginError = document.getElementById("login-error");
const registerError = document.getElementById("register-error");
const loginButton = document.getElementById("login-submit");
const registerButton = document.getElementById("register-submit");
const loginTitle = document.getElementById("login-title");
const loginIntro = document.getElementById("login-intro");
const loginTab = document.getElementById("show-login");
const registerTab = document.getElementById("show-register");

try { if (localStorage.getItem("wine-theme") === "dark") document.body.dataset.theme = "dark"; } catch {}

function showMode(mode) {
  const signingUp = mode === "register";
  loginForm.hidden = signingUp;
  registerForm.hidden = !signingUp;
  loginTab.classList.toggle("active", !signingUp);
  registerTab.classList.toggle("active", signingUp);
  loginTab.setAttribute("aria-selected", String(!signingUp));
  registerTab.setAttribute("aria-selected", String(signingUp));
  loginTitle.textContent = signingUp ? "Create account" : "Sign in";
  loginIntro.textContent = signingUp
    ? "Create an account to open the shop's register checks and reports."
    : "Sign in to open the register checks, government rates, and reports.";
  (signingUp ? registerForm : loginForm).querySelector("input")?.focus();
}

loginTab.addEventListener("click", () => showMode("login"));
registerTab.addEventListener("click", () => showMode("register"));

document.querySelectorAll(".password-visibility").forEach(button => {
  button.addEventListener("click", () => {
    const input = document.getElementById(button.dataset.passwordTarget);
    if (!input) return;
    const showing = input.type === "password";
    input.type = showing ? "text" : "password";
    button.setAttribute("aria-label", showing ? "Hide password" : "Show password");
    button.setAttribute("aria-pressed", String(showing));
  });
});

fetch("/api/auth/session", { headers: { accept: "application/json" } })
  .then(response => response.json())
  .then(session => { if (session.authenticated) window.location.replace("/"); })
  .catch(() => { loginError.textContent = "The sign-in service could not be reached. Refresh and try again."; });

loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  loginError.textContent = "";
  loginButton.disabled = true;
  loginButton.textContent = "Signing in…";
  const values = new FormData(loginForm);
  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ username: values.get("username"), password: values.get("password"), rememberMe: values.get("rememberMe") === "on" }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Sign-in failed. Check the username and password.");
    window.location.replace("/");
  } catch (error) {
    loginError.textContent = error.message || "Sign-in failed. Check the username and password.";
    loginButton.disabled = false;
    loginButton.textContent = "Sign in";
  }
});

registerForm.addEventListener("submit", async event => {
  event.preventDefault();
  registerError.textContent = "";
  const values = new FormData(registerForm);
  const password = String(values.get("password") || "");
  if (password !== String(values.get("passwordConfirm") || "")) {
    registerError.textContent = "The passwords do not match.";
    return;
  }
  registerButton.disabled = true;
  registerButton.textContent = "Creating account…";
  try {
    const response = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ username: values.get("username"), password, rememberMe: values.get("rememberMe") === "on" }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "The account could not be created.");
    window.location.replace("/");
  } catch (error) {
    registerError.textContent = error.message || "The account could not be created.";
    registerButton.disabled = false;
    registerButton.textContent = "Create account";
  }
});
