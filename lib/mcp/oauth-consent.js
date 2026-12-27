import { randomBytes } from "node:crypto";

const escapeText = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

// Serve an isolated page without the site's analytics scripts. The account
// is read from the session, never from client-supplied registration metadata.
export function consentPage(email, scopes, csrf, { assistant, redirectUri, refresh }, headers) {
  const nonce = randomBytes(18).toString("base64");
  const name = escapeText(assistant);
  const reports = scopes.includes("collato:reports");
  return new Response(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect ${name} · Collato</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;background:#f8f9f5;color:#24372d;font:16px/1.55 system-ui,sans-serif}
main{max-width:32rem;margin:clamp(1rem,8vh,6rem) auto;padding:1rem}
header{display:flex;align-items:center;gap:.6rem;font-weight:700;font-size:1.2rem;margin:0 0 1.6rem .3rem}
svg{color:#285c45;flex-shrink:0}section{background:white;border:1px solid #dde4d9;border-radius:1.25rem;padding:clamp(1.25rem,5vw,2rem)}
h1{font-size:1.7rem;letter-spacing:-.04em;line-height:1.2;margin:0 0 1rem;overflow-wrap:anywhere}
p{margin:.8rem 0}strong{overflow-wrap:anywhere}ul{padding-left:1.3rem}li{margin:.6rem 0}li::marker{color:#285c45}
aside{background:#eef3e9;color:#285c45;border-radius:.8rem;padding:1rem;font-size:.9rem}
form{display:flex;gap:.7rem;margin-top:1.5rem}button{background:#fff;color:#285c45;border:1px solid #d7e0d2;border-radius:.8rem;cursor:pointer;font:inherit;font-weight:600;padding:.8rem 1rem;flex:1}
button:last-child{color:#fff;background:#285c45;border-color:#285c45}button:hover{box-shadow:0 0 0 2px #b9cdb9}button:focus-visible{outline:3px solid #538c69;outline-offset:3px}
</style></head><body>
<main><header><svg width="30" height="34" viewBox="0 0 30 34" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="5"><path d="M9 12 4 23M20 5 10 29"/><path stroke="#94b47c" d="M26 10 20 25"/></svg>Collato</header>
<section><h1>Connect ${name} to Collato?</h1>
<p>Signed in as <strong>${escapeText(email)}</strong></p>
<p>Connecting allows <strong>${name}</strong> to do the following.</p>
<ul>${scopes.includes("collato:read") ? "<li>Read updates, tasks, projects and measurements on your personal board, including entries from other sources.</li>" : ""}
${scopes.includes("collato:write") ? "<li>Save and correct personal updates, create tasks and change task status. Collato keeps earlier versions of corrections.</li>" : ""}
${reports ? "<li><strong>Read team and organization reports</strong> for organizations you own, including information from team members.</li>" : ""}</ul>
<aside>${reports ? "Team access is read-only. Personal updates stay separate." : "Your team workspaces stay separate."} Access lasts up to ${refresh ? "30 days" : "one hour"}. You can disconnect Collato in ${name}.</aside>
<form action="/oauth/authorize" method="post">
<input type="hidden" name="csrf" value="${csrf}">
<button name="decision" value="deny">Cancel</button><button name="decision" value="allow">Connect</button>
</form></section></main></body></html>`, {
    headers: {
      ...headers,
      // no-referrer would suppress Origin on the same-origin consent POST.
      "Referrer-Policy": "strict-origin",
      "Content-Type": "text/html; charset=utf-8",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' ${new URL(redirectUri).origin}`
    }
  });
}
