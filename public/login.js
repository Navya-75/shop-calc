const form = document.getElementById("login-form");
const errorMessage = document.getElementById("login-error");
const submitButton = document.getElementById("login-submit");

if (localStorage.getItem("wine-theme") === "dark") document.body.dataset.theme = "dark";

fetch("/api/auth/session", { headers: { accept: "application/json" } })
  .then(response => response.json())
  .then(session => {
    if (!session.enabled || session.authenticated) window.location.replace("/");
  })
  .catch(() => { errorMessage.textContent = "The sign-in service could not be reached. Refresh and try again."; });

form.addEventListener("submit", async event => {
  event.preventDefault();
  errorMessage.textContent = "";
  submitButton.disabled = true;
  submitButton.textContent = "Signing in…";
  const values = new FormData(form);
  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ username: values.get("username"), password: values.get("password") }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Sign-in failed. Check the username and password.");
    window.location.replace("/");
  } catch (error) {
    errorMessage.textContent = error.message || "Sign-in failed. Check the username and password.";
    submitButton.disabled = false;
    submitButton.textContent = "Sign in";
  }
});
