"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { readResponsePayload } from "@/lib/client-api";

const base = "/api/integrations/sharepoint";

export function SharePointImport({ workspaceSlug }) {
  const router = useRouter();
  const [connection, setConnection] = useState(null);
  const [checked, setChecked] = useState(false);
  const [sites, setSites] = useState([]);
  const [site, setSite] = useState(null);
  const [drives, setDrives] = useState([]);
  const [drive, setDrive] = useState(null);
  const [folders, setFolders] = useState([]);
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setChecked(false); setConnection(null); setSites([]); setSite(null);
    setDrives([]); setDrive(null); setFolders([]); setItems([]); setSelected({});
    setError(""); setMessage("");
    fetch(`${base}/connection?workspaceSlug=${encodeURIComponent(workspaceSlug)}`)
      .then(async response => { const result = await readResponsePayload(response); if (!response.ok) throw new Error(result.error || "Could not check SharePoint connection."); if (active) setConnection(result.connection || null); })
      .catch(error => { if (active) setError(error.message); })
      .finally(() => { if (active) setChecked(true); });
    return () => { active = false; };
  }, [workspaceSlug]);

  async function request(path, options) {
    const response = await fetch(`${base}/${path}`, options);
    const result = await readResponsePayload(response);
    if (!response.ok) throw new Error(result.error || "Could not load SharePoint.");
    return result;
  }
  async function run(action) {
    setBusy(true); setError(""); setMessage("");
    try { await action(); } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  function browseSites() {
    run(async () => { const result = await request(`sites?workspaceSlug=${encodeURIComponent(workspaceSlug)}`); setSites(result.sites || []); setSite(null); setDrive(null); setDrives([]); setItems([]); setSelected({}); if (!result.sites?.length) setMessage("No SharePoint sites found."); });
  }
  function browseDrives(nextSite) {
    run(async () => { const result = await request(`drives?workspaceSlug=${encodeURIComponent(workspaceSlug)}&siteId=${encodeURIComponent(nextSite.id)}`); setSite(nextSite); setDrive(null); setDrives(result.drives || []); setItems([]); setSelected({}); if (!result.drives?.length) setMessage("No document libraries found."); });
  }
  function browseItems(nextDrive, nextFolders = []) {
    run(async () => { const folderId = nextFolders[nextFolders.length - 1]?.id || ""; const result = await request(`items?workspaceSlug=${encodeURIComponent(workspaceSlug)}&driveId=${encodeURIComponent(nextDrive.id)}${folderId ? `&itemId=${encodeURIComponent(folderId)}` : ""}`); setDrive(nextDrive); setFolders(nextFolders); setItems(result.items || []); setSelected({}); if (!result.items?.length) setMessage("This folder is empty."); });
  }
  function importFiles() {
    run(async () => {
      const result = await request("import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceSlug, siteId: site?.id || "", siteName: site?.displayName || site?.name || "", driveId: drive.id, driveName: drive.name, items: items.filter(item => selected[item.id]).map(item => ({ id: item.id, name: item.name })) }) });
      setSelected({}); setMessage(`${result.imported?.length || 0} files imported.${result.failed?.length ? ` ${result.failed.length} failed: ${result.failed.map(item => `${item.name}: ${item.error}`).join("; ")}` : ""}`); router.refresh();
    });
  }
  const selectedCount = Object.values(selected).filter(Boolean).length;
  return <div className="mt-5 space-y-4 text-sm">
    <p className="leading-6 text-base-content/60">Bring reference documents into this workspace from your Microsoft account.</p>
    <div className="flex flex-wrap items-center gap-3"><button type="button" className="btn btn-outline btn-sm" disabled={!checked || busy} onClick={connection ? browseSites : () => { window.location.href = `${base}/connect?workspaceSlug=${encodeURIComponent(workspaceSlug)}`; }}>{busy ? "Loading…" : connection ? "Browse SharePoint" : "Connect SharePoint"}</button>{connection && <><span className="text-xs text-base-content/55">{connection.microsoftAccountEmail || "Microsoft connected"}</span><button type="button" className="btn btn-ghost btn-xs" disabled={busy} onClick={() => run(async () => { await request("connection", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceSlug }) }); setConnection(null); setSites([]); setSite(null); setDrive(null); setDrives([]); setItems([]); setMessage("Disconnected. Imported files are still in your knowledge base."); })}>Disconnect</button></>}</div>
    {error && <p role="alert" className="text-error">{error}</p>}{message && <p role="status" className="leading-6">{message}</p>}
    {sites.length > 0 && <div><h3 className="mb-2 text-xs text-base-content/55">Sites</h3><div className="flex flex-wrap gap-2">{sites.map(item => <button type="button" key={item.id} className={`btn btn-sm ${site?.id === item.id ? "btn-primary" : "btn-outline"}`} onClick={() => browseDrives(item)} disabled={busy}>{item.displayName || item.name}</button>)}</div></div>}
    {drives.length > 0 && <div><h3 className="mb-2 text-xs text-base-content/55">Document libraries</h3><div className="flex flex-wrap gap-2">{drives.map(item => <button type="button" key={item.id} className={`btn btn-sm ${drive?.id === item.id ? "btn-primary" : "btn-outline"}`} onClick={() => browseItems(item)} disabled={busy}>{item.name}</button>)}</div></div>}
    {drive && <section className="rounded-xl border border-base-300 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><nav aria-label="SharePoint folders" className="flex min-w-0 flex-wrap items-center gap-2"><button type="button" className="link" disabled={busy} onClick={() => browseItems(drive)}>{drive.name}</button>{folders.map((folder, index) => <span key={folder.id}> / <button type="button" className="link" disabled={busy} onClick={() => browseItems(drive, folders.slice(0, index + 1))}>{folder.name}</button></span>)}</nav><button type="button" className="btn btn-primary btn-sm" disabled={!selectedCount || busy} onClick={importFiles}>Import {selectedCount ? `(${selectedCount})` : "files"}</button></div><ul className="mt-4 divide-y divide-base-300">{items.map(item => <li key={item.id} className="py-3">{item.folder ? <button type="button" className="link text-left" disabled={busy} onClick={() => browseItems(drive, [...folders, item])}>{item.name} →</button> : <label className="flex cursor-pointer items-center gap-3"><input type="checkbox" className="checkbox checkbox-sm" checked={Boolean(selected[item.id])} onChange={event => setSelected(current => ({ ...current, [item.id]: event.target.checked }))} disabled={busy} /><span className="break-all">{item.name}</span></label>}</li>)}</ul></section>}
  </div>;
}
