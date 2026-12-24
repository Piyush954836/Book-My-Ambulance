import {
  documentError,
  submitDocument,
  verificationError,
} from "../src/verification";
import { useEffect, useState, useCallback } from "react";
import { api } from "../src/api";
const proof = {
  hospitals: "Hospital registration certificate",
  users: "Staff authorization or driver licence",
  doctors: "Medical registration certificate",
  ambulances: "Ambulance registration certificate",
};
function title(item) {
  if (item.type !== "users") return proof[item.type];
  return (
    {
      admin: "Administrator authorization letter",
      driver: "Driving licence",
      doctor: "Doctor account authorization",
    }[item.accountRole] || "Staff authorization letter"
  );
}
const status = {
  missing: "Document needed",
  rejected: "Changes needed",
  pending: "Under review",
  approved: "Approved",
};
const button =
  "rounded-lg bg-teal-800 text-white px-4 py-2 font-medium disabled:opacity-50";
export default function Verification({ token, close, roster }) {
  const [expanded, expand] = useState(!roster);
  const [all, showAll] = useState(false);
  const [uploadError, report] = useState("");
  const [uploading, uploadId] = useState("");
  const [query, filter] = useState("");
  const [items, set] = useState(null),
    [error, warn] = useState(""),
    [busy, lock] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const { data } = await api.get("/api/verification", {
        headers: token ? { "X-Verification": token } : {},
      });
      set(data);
      warn("");
    } catch (e) {
      warn(
        verificationError(e, "Could not check verification. Sign in again."),
      );
    }
  }, [token, roster]);
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => clearInterval(timer);
  }, [refresh]);
  async function upload(item, file) {
    if (!file) return;
    uploadId(item.type + item.id);
    report("");
    const problem = documentError(file);
    if (problem) return report(problem);
    lock(true);
    try {
      await submitDocument(item, file, token);
      await refresh();
    } catch (e) {
      report(verificationError(e, "Upload failed. Try again."));
    } finally {
      lock(false);
    }
  }
  const outstanding = items?.filter((i) => i.state !== "approved") || [];
  const needed = outstanding.filter((i) => i.state !== "pending").length;
  const visible = (roster && !all ? outstanding : items || []).filter((i) =>
    (i.label + " " + title(i)).toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <section className="grid gap-3 text-sm text-slate-800 min-w-0">
      <div className="flex justify-between items-center">
        {roster ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => expand(!expanded)}
            className="font-semibold text-teal-900 text-left"
          >
            {expanded ? "Hide documents" : "Verification documents"}{" "}
            {items &&
              " / " +
                needed +
                " needed / " +
                (outstanding.length - needed) +
                " under review"}
          </button>
        ) : (
          <h2 className="font-semibold text-lg">Verification</h2>
        )}
        <button
          type="button"
          onClick={refresh}
          className="text-teal-800 underline"
        >
          Refresh
        </button>
      </div>

      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {expanded && (
        <>
          {roster && (
            <div className="flex flex-wrap items-center gap-3">
              <input
                className="rounded-lg border border-slate-300 p-2 flex-1 min-w-0"
                placeholder="Find a name or vehicle"
                aria-label="Find a verification record"
                value={query}
                onChange={(e) => filter(e.target.value)}
              />
              <label>
                <input
                  type="checkbox"
                  checked={all}
                  onChange={(e) => showAll(e.target.checked)}
                />{" "}
                Include approved
              </label>
            </div>
          )}
          {needed > 0 && (
            <p>
              Choose one JPEG or PNG up to 2 MB per document. Files go directly
              to review. Hide personal details unrelated to verification.
            </p>
          )}
          {items && !needed && (
            <p className="p-3 bg-teal-50 rounded-lg text-teal-900">
              {outstanding.length
                ? "All documents submitted. Waiting for Operations to review them."
                : roster
                  ? "All records approved."
                  : "Approved. Sign in to continue."}
            </p>
          )}
          <div aria-live="polite" className="grid gap-3 min-w-0">
            {!items
              ? error
                ? null
                : "Checking status..."
              : visible.map((i) => (
                  <article
                    key={i.type + i.id}
                    className="rounded-xl border border-slate-200 bg-white p-4 grid gap-2 min-w-0 break-words"
                  >
                    <strong>{title(i)}</strong>
                    <span>{i.label}</span>
                    <p
                      className={
                        i.state === "rejected"
                          ? "text-red-700"
                          : "text-teal-800"
                      }
                    >
                      {status[i.state]}
                    </p>
                    {i.reason && <p>Reviewer feedback: {i.reason}</p>}
                    {["missing", "rejected"].includes(i.state) && (
                      <label className="grid gap-2 min-w-0">
                        <span className="rounded-lg w-fit bg-teal-800 text-white font-medium px-4 py-2 cursor-pointer focus-within:ring-2">
                          {busy && uploading === i.type + i.id
                            ? "Uploading..."
                            : i.state === "rejected"
                              ? "Upload replacement"
                              : "Upload document"}
                          <input
                            type="file"
                            accept="image/png,image/jpeg"
                            className="sr-only"
                            disabled={busy}
                            onChange={(e) => {
                              upload(i, e.target.files[0]);
                              e.target.value = "";
                            }}
                          />
                        </span>
                        {uploadError && uploading === i.type + i.id && (
                          <span role="alert" className="text-red-700">
                            {uploadError}
                          </span>
                        )}
                      </label>
                    )}
                  </article>
                ))}
          </div>
        </>
      )}
      {close && (
        <>
          <p>
            Sign in again to check progress or access your approved account.
          </p>
          <button
            type="button"
            disabled={busy}
            className={button}
            onClick={close}
          >
            Back to sign in
          </button>
        </>
      )}
    </section>
  );
}
export function Review({ item, run, http, token }) {
  const [url, set] = useState(""),
    [ready, loaded] = useState(false),
    [error, warn] = useState(""),
    [reason, explain] = useState(null);
  const path = "/reviews/" + item.type + "/" + item.id;
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  async function preview() {
    try {
      const { data } = await http.get(path + "/" + item.revision, {
        responseType: "blob",
        headers: { Authorization: "Bearer " + token },
      });
      warn("");
      set(URL.createObjectURL(data));
    } catch {
      warn("Document unavailable. Refresh the queue.");
    }
  }
  const decide = (decision) =>
    run(path, { decision, revision: item.revision, reason });
  return (
    <article className="bg-white border border-slate-200 p-5 rounded-xl grid gap-3 shadow-sm min-w-0 break-words">
      <p className="text-sm text-teal-800">
        {item.organization} / {title(item)} / #{item.id}
      </p>
      <strong>{item.label}</strong>
      {item.revision == null ? (
        <p role="alert">
          Verification requires the updated server. Restart the demo or open the
          updated portal.
        </p>
      ) : !url ? (
        <button className={button} onClick={preview}>
          View document
        </button>
      ) : (
        <img
          src={url}
          alt="Submitted credential"
          className="w-full max-h-[65vh] object-contain bg-slate-100"
          onLoad={() => loaded(true)}
          onError={() => warn("Unreadable image. Request a new copy.")}
        />
      )}
      {error && <p role="alert">{error}</p>}
      {url && (
        <>
          {!item.hospitalReady && item.type !== "hospitals" && (
            <p>Approve the hospital first.</p>
          )}
          {reason === null ? (
            <div className="flex gap-3">
              <button
                className={button}
                disabled={
                  !ready || (!item.hospitalReady && item.type !== "hospitals")
                }
                onClick={() => decide("approve")}
              >
                Approve
              </button>
              <button
                className="text-red-800 border border-red-200 px-4 rounded-lg"
                onClick={() => explain("")}
              >
                Request changes
              </button>
            </div>
          ) : (
            <>
              <label>
                What should the applicant correct? (5-255 characters)
                <textarea
                  className="w-full border rounded-lg p-3"
                  maxLength={255}
                  value={reason}
                  onChange={(e) => explain(e.target.value)}
                />
              </label>
              <div className="flex gap-4">
                <button
                  className={button}
                  disabled={reason.trim().length < 5}
                  onClick={() => decide("reject")}
                >
                  Send feedback
                </button>
                <button onClick={() => explain(null)}>Cancel</button>
              </div>
            </>
          )}
        </>
      )}
    </article>
  );
}
