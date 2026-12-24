import { useState, useEffect } from "react";
import { api, errorText } from "../api";
import { Button, Field, Input, Notice, Screen } from "../ui";

export function Schedule({ onBack }) {
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [updated, setUpdated] = useState(0);
  useEffect(() => {
    let gone = false;
    const load = () =>
      api
        .get("/api/public/scheduled")
        .then(({ data }) => {
          if (!gone) setRows(data);
        })
        .catch(() => {
          if (!gone) setError("Could not refresh your requests.");
        });
    load();
    const t = setInterval(load, 30000);
    return () => {
      gone = true;
      clearInterval(t);
    };
  }, [updated]);
  async function send(event, id) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = event.currentTarget;
    try {
      if (id) await api.post("/api/public/scheduled/" + id + "/cancel");
      else {
        const body = Object.fromEntries(new FormData(form));
        body.scheduled_at = new Date(body.scheduled_at).toISOString();
        body.caller_phone = body.caller_phone.replace(/[\s-]/g, "");
        await api.post("/api/public/scheduled", body);
        form.reset();
      }
      setUpdated((n) => n + 1);
    } catch (err) {
      setError(
        errorText(err, "Could not confirm this change. Check your requests."),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen>
      <div className="max-w-md mx-auto p-5 flex flex-col gap-5">
        <button onClick={onBack} className="text-brand-700 text-left">
          ← Back to emergency booking
        </button>
        <h1 className="text-2xl font-bold">Scheduled transport</h1>
        <Notice>
          For planned journeys only. A request does not reserve an ambulance.
          Wait for dispatch to confirm your arrangements by phone.
        </Notice>
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
        {rows.map((row) => (
          <article
            key={row.id}
            className="bg-white rounded-xl p-4 border border-line space-y-2"
          >
            <strong className="capitalize">
              {row.status} · #{row.id}
            </strong>
            <p>{new Date(row.scheduled_at).toLocaleString()}</p>
            <p className="break-words">
              {row.pickup_address} → {row.destination}
            </p>
            {["requested", "confirmed"].includes(row.status) &&
              Date.parse(row.scheduled_at) > Date.now() && (
                <button
                  className="text-red-700"
                  disabled={busy}
                  onClick={(e) => {
                    if (window.confirm("Cancel this scheduled journey?"))
                      send(e, row.id);
                  }}
                >
                  Cancel request
                </button>
              )}
          </article>
        ))}
        <form onSubmit={send} className="flex flex-col gap-4">
          {[
            ["pickup_address", "Pickup address"],
            ["destination", "Destination"],
            [
              "scheduled_at",
              "Pickup time · local to this device",
              "datetime-local",
            ],
            ["caller_phone", "Callback number", "tel"],
            ["notes", "Transport needs (optional)"],
          ].map(([name, label, type]) => (
            <Field key={name} label={label} htmlFor={name}>
              <Input
                name={name}
                id={name}
                required={name !== "notes"}
                type={type || "text"}
                maxLength={300}
              />
            </Field>
          ))}
          <Button type="submit" disabled={busy}>
            Request scheduled transport
          </Button>
        </form>
      </div>
    </Screen>
  );
}

export function Share({ id }) {
  const [link, setLink] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function change(create) {
    setBusy(true);
    setMessage("");
    const path = "/api/public/requests/" + id + "/share";
    try {
      if (create) {
        const { data } = await api.post(path);
        setLink(location.origin + location.pathname + "#family=" + data.token);
        setMessage(
          "Valid until " +
            new Date(data.expires).toLocaleTimeString() +
            " or the end of the trip.",
        );
      } else {
        await api.delete(path);
        setLink("");
        setMessage("Sharing stopped.");
      }
    } catch {
      setMessage("Could not confirm the change. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-2 text-sm">
      <h3 className="font-semibold">Family updates</h3>
      <p>
        Anyone with the link can follow trip milestones for one hour. No names
        or locations are shared. Creating a link replaces the previous one.
      </p>
      <div className="flex gap-4">
        <button
          disabled={busy}
          className="text-brand-700 font-semibold"
          onClick={() => change(true)}
        >
          Create link
        </button>
        <button
          disabled={busy}
          className="text-red-700"
          onClick={() => change(false)}
        >
          Stop sharing
        </button>
      </div>
      {link && (
        <>
          <Input
            aria-label="Family link"
            readOnly
            value={link}
            onFocus={(e) => e.target.select()}
          />
          <button
            className="text-brand-700"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link);
                setMessage("Copied.");
              } catch {
                setMessage("Select the link and copy manually.");
              }
            }}
          >
            Copy link
          </button>
        </>
      )}
      <p role="status">{message}</p>
    </section>
  );
}

export function Family({ token }) {
  const [data, set] = useState(null);
  const [error, fail] = useState("");
  useEffect(() => {
    let done = false,
      timer;
    async function read() {
      try {
        const r = await api.post(
          "/api/public/family",
          { token },
          { timeout: 8000 },
        );
        if (done) return;
        set(r.data);
        fail("");
      } catch (e) {
        if (done) return;
        set(null);
        if (e.response?.status === 404) {
          fail("This link has expired, was revoked or the trip has ended.");
          return;
        }
        fail("Updates unavailable. Retrying…");
      }
      timer = setTimeout(read, 10000);
    }
    read();
    return () => {
      done = true;
      clearTimeout(timer);
    };
  }, [token]);
  return (
    <Screen>
      <section className="max-w-md mx-auto p-6 space-y-4">
        <h1 className="text-2xl font-bold">Family updates</h1>
        {data ? (
          <div className="rounded-xl bg-white border border-line p-5 space-y-3">
            <h2 className="font-semibold">
              {data.arrived
                ? "Arrived at hospital"
                : data.picked_up
                  ? "Patient picked up"
                  : data.ambulance_search === "assigned"
                    ? "Ambulance assigned"
                    : data.ambulance_search === "failed"
                      ? "No driver accepted"
                      : "Waiting for an ambulance"}
            </h2>
            <p>
              {data.hospital_confirmed
                ? "Receiving hospital confirmed"
                : "Awaiting hospital confirmation"}
            </p>
            <small>
              Link expires {new Date(data.expires_at).toLocaleTimeString()}
            </small>
          </div>
        ) : (
          <p>{error || "Checking trip…"}</p>
        )}
        <a href="/" className="inline-block text-brand-700">
          Open ambulance booking
        </a>
      </section>
    </Screen>
  );
}
