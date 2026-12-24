import {Review} from './Verification';
import { useState, useEffect, useCallback } from "react";
import axios from "axios";
import { API_BASE_URL } from "../src/api";
const http = axios.create({
  baseURL: API_BASE_URL + "/api/operations",
  timeout: 15000,
});
const card =
  "bg-white border border-slate-200 p-5 rounded-xl grid gap-3 shadow-sm";
const btn =
  "bg-teal-800 text-white px-4 py-2 rounded-lg disabled:opacity-50 hover:bg-teal-900";
const field = "border border-slate-300 rounded-lg px-3 py-2 bg-white w-full";
function Form({ fields, label, send }) {
  return (
    <form
      className={card}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        send(Object.fromEntries(new FormData(form))).then((ok) => {
          if (ok) form.reset();
        });
      }}
    >
      {fields.map(([key, text, type = "text"]) => (
        <label key={key}>
          {text}
          <input className={field} required name={key} type={type} step="any" />
        </label>
      ))}
      <button className={btn}>{label}</button>
    </form>
  );
}
function Case({ item: i, run, me, hospitals }) {
  const [hospitalId, set] = useState("");
  const alert = [
    i.escalation,
    i.stale ? "GPS stale" : null,
    i.pickup_delay ? "Check pickup delay" : null,
    i.ambulance_search === "failed" ? "No driver accepted" : null,
    i.status === "unplaced" ? "No hospital accepted" : null,
    i.accepted_at && i.holds < (i.needs_icu ? 2 : 1)
      ? "Resource reservation incomplete"
      : null,
  ].filter(Boolean);
  function act(action, label) {
    const reason = prompt(label + " · Record call reference or reason");
    if (reason)
      run("/cases/" + i.id + "/" + action, {
        reason,
        ambulanceId: i.ambulance_id,
        hospitalId: Number(hospitalId),
      });
  }
  const owned = i.dispatcher_id === me;
  return (
    <article className={card}>
      <strong className="text-lg">
        #{i.id} · {i.status} · {i.severity} · {i.complaint}
      </strong>
      {alert.length > 0 && (
        <p role="alert" className="bg-red-50 p-3 text-red-800 rounded">
          {alert.join(" · ")}
        </p>
      )}
      <p>
        {new Date(i.dispatched_at).toLocaleString()} · {i.owner || "Unclaimed"}
      </p>
      <p>
        {i.pickup_address || [i.patient_lat, i.patient_lng].join(", ")} ·{" "}
        <a className="text-blue-700" href={"tel:" + i.caller_phone}>
          {i.caller_phone}
        </a>
      </p>
      <p>
        {i.vehicle_number || i.ambulance_search}{" "}
        {i.contact && (
          <a className="text-blue-700" href={"tel:" + i.contact}>
            {" "}
            · Crew {i.contact}
          </a>
        )}{" "}
        {i.location_updated_at &&
          " · GPS " + new Date(i.location_updated_at).toLocaleTimeString()}
      </p>
      <p>
        {i.destination || "Destination unconfirmed"} · {i.holds} resource holds
      </p>
      {!owned ? (
        <button
          className={btn}
          onClick={() => act("claim", "Take responsibility")}
        >
          Take responsibility
        </button>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <button className={btn} onClick={() => act("note", "Log call")}>
              Log call
            </button>
            {i.escalation && (
              <button
                className={btn}
                onClick={() => act("resolve", "Confirm assistance provided")}
              >
                Resolve alert
              </button>
            )}
            {!i.picked_up_at &&
              (i.ambulance_id || i.ambulance_search === "failed") && (
                <button
                  className={btn}
                  onClick={() => {
                    if (
                      !i.ambulance_id ||
                      confirm(
                        "Have you contacted the crew and confirmed release before pickup? This takes them offline.",
                      )
                    )
                      act("retry", "Expand driver search");
                  }}
                >
                  {i.ambulance_id
                    ? "Release & reassign"
                    : "Expand driver search"}
                </button>
              )}
          </div>
          {i.status === "unplaced" && (
            <>
              <select
                className={field}
                onChange={(e) => set(e.target.value)}
                value={hospitalId}
              >
                <option value="">Additional hospital…</option>
                {hospitals.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name} · {h.city} {h.phone}
                  </option>
                ))}
              </select>
              <button
                className={btn}
                disabled={!hospitalId}
                onClick={() => act("hospital", "Contact additional hospital")}
              >
                Request acceptance
              </button>
            </>
          )}
        </>
      )}
    </article>
  );
}
export default function Operations() {
  const [session, set] = useState(() =>
    JSON.parse(sessionStorage.getItem("operations") || "null"),
  );
  const [data, update] = useState(null),
    [history, log] = useState([]),
    [message, say] = useState(""),
    [busy, lock] = useState(false),
    [offline, warn] = useState(false);
  const [filter,setFilter]=useState("all")
const [search,setSearch]=useState("")
const visible=(data?.cases||[]).filter(i=>{
 const urgent=i.escalation||i.stale||i.pickup_delay||i.ambulance_search==="failed"||i.status==="unplaced"||(i.accepted_at&&i.holds<(i.needs_icu?2:1))
 return (filter==="all"||(filter==="mine"&&i.dispatcher_id===data.me)||(filter==="alerts"&&urgent))&&[i.id,i.caller_phone,i.pickup_address,i.destination,i.vehicle_number].join(" ").toLowerCase().includes(search.trim().toLowerCase())
})
const review = session?.role === "reviewer";
  function logout() {
    sessionStorage.removeItem("operations");
    set(null);
    update(null);
    log([]);
  }
  const refresh = useCallback(async () => {
    if (!session) return;
    const headers = { Authorization: "Bearer " + session.token };
    try {
      const [result, events] = await Promise.all([
        http.get(review ? "/reviews" : "/queue", { headers }),
        http.get("/history", { headers }),
      ]);
      if (sessionStorage.getItem("operations") !== JSON.stringify(session))
        return;
      update(result.data);
      log(events.data);
      warn(false);
    } catch (e) {
      warn(true);
      if ([401, 403].includes(e.response?.status)) logout();
    }
  }, [session, review]);
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 6000);
    return () => clearInterval(timer);
  }, [refresh]);
  async function run(path, body) {
    if (busy) return false;
    lock(true);
    say("");
    try {
      const res = await http.post(path, body, {
        headers: { Authorization: "Bearer " + session?.token },
      });
      if (path === "/login") {
        set(res.data);
        sessionStorage.setItem("operations", JSON.stringify(res.data));
        warn(false);
      } else {
        say(
          path === "/calls"
            ? "Request #" +
                res.data.id +
                " recorded. Check crew and destination below."
            : res.data.reference ? "Approved / "+res.data.reference : body.decision==="reject"?"Rejection sent":"Saved",
        );
        await refresh();
      }
      return true;
    } catch (e) {
      say(
        e.response?.data?.error ||
          "Request failed. Check the queue before retrying.",
      );
      return false;
    } finally {
      lock(false);
    }
  }
  return (
    <main className="operations min-h-screen bg-slate-50 text-slate-800 p-5">
      <div className={session?"mx-auto max-w-5xl grid gap-5":"mx-auto max-w-lg grid gap-5 pt-[10vh]"}>
        <header className="flex items-center justify-between">
          <a href="/" className="text-blue-700">
            ← Hospital portal
          </a>
          {session && (
            <button className={btn} onClick={logout}>
              Sign out
            </button>
          )}
        </header>
        <h1 className="text-3xl font-bold">
          {!session
            ? "Operations sign in"
            : review
              ? "Independent verification"
              : "Dispatch desk"}
        </h1>
        {offline && (
          <p role="alert" className="bg-red-100 p-4">
            Connection interrupted. Data may be stale. Use phone backup.
          </p>
        )}
        {message && (
          <p role="status" className="sticky top-1 bg-blue-100 rounded p-3">
            {message}
          </p>
        )}
        <fieldset disabled={busy} className="grid gap-4">
          {!session ? (
            <Form
              fields={[
                ["email", "Operator email", "email"],
                ["password", "Password", "password"],
              ]}
              label="Sign in"
              send={(body) => run("/login", body)}
            />
          ) : !data ? (
            "Loading…"
          ) : review ? (
            <>
              <p>Review the hospital first, then each account. Check credentials with the issuer. Choose Approve or Request changes.</p>
              {!data.length && "No documents waiting. Only submitted documents appear here."}
              <button className="text-teal-800 justify-self-start underline" onClick={refresh}>Refresh reviews ({data.length})</button>
              {data.map(r=><Review key={[r.type,r.id,r.revision].join('/')} item={r} run={run} http={http} token={session.token}/>)}
            </>
          ) : (
            <>
              <details>
                <summary className="cursor-pointer font-semibold text-blue-800">
                  + Telephone request
                </summary>
                <Form
                  fields={[
                    ["caller_phone", "Caller number", "tel"],
                    ["pickup_address", "Address and landmark"],
                    ["patient_lat", "Pickup latitude", "number"],
                    ["patient_lng", "Pickup longitude", "number"],
                    ["notes", "Caller description"],
                  ]}
                  label="Submit and dispatch"
                  send={(body) => run("/calls", body)}
                />
              </details>
              <h2 className="font-semibold text-xl">
                Active requests · {data.cases.length}
              </h2>
              <section className={card}>
                <strong>Last 24 hours / {data.metrics.total} requests</strong>
                <p>
                  {data.metrics.handovers} handed over /{" "}
                  {data.metrics.cancellations} cancelled /{" "}
                  {data.metrics.failures} failed searches
                </p>
                <p>
                  Average wait for crew assignment{" "}
                  {data.metrics.assignment == null
                    ? "N/A"
                    : data.metrics.assignment + "s"}{" "}
                  / Hospital acceptance{" "}
                  {data.metrics.acceptance == null
                    ? "N/A"
                    : data.metrics.acceptance + "s"}
                </p>
              </section>
              <h2 className="sr-only">Cases</h2>
              <div className="flex flex-wrap gap-2">
<input type="search" aria-label="Search active requests" placeholder="Case ID, phone, address or vehicle" className={field+" flex-1 min-w-48"} value={search} onChange={e=>setSearch(e.target.value)}/>
{[["all","All"],["alerts","Needs attention"],["mine","Assigned to me"]].map(([id,title])=><button key={id} aria-pressed={filter===id} className={filter===id?btn:"bg-white rounded-lg border border-line px-3 py-2"} onClick={()=>setFilter(id)}>{title}</button>)}
</div>
{!visible.length&&<p className={card} role="status">{data.cases.length?"No requests match your filters.":"No active requests."}</p>}
{visible.map((i) => (
                <Case
                  key={i.id}
                  item={i}
                  run={run}
                  me={data.me}
                  hospitals={data.hospitals}
                />
              ))}
              <h2 className="font-semibold text-xl">
                Scheduled transport · {data.trips.length}
              </h2>
              <p>
                Arrange the vehicle by telephone before confirming. Scheduled
                trips do not send an emergency request.
              </p>
              {data.trips.map((t) => (
                <article className={card} key={t.id}>
                  <strong>
                    #{t.id} · {new Date(t.scheduled_at).toLocaleString()} ·{" "}
                    {t.status}
                  </strong>
                  {t.pickup_address} → {t.destination}
                  <p>
                    {t.caller_phone} · {t.notes}
                  </p>
                  {(t.status === "requested"
                    ? ["confirmed", "declined"]
                    : ["completed"]
                  ).map((status) => (
                    <button
                      key={status}
                      className={btn}
                      onClick={() => {
                        const reason = prompt(
                          "Record provider and call reference or reason",
                        );
                        if (reason)
                          run("/scheduled/" + t.id, { status, reason });
                      }}
                    >
                      Mark {status}
                    </button>
                  ))}
                </article>
              ))}
            </>
          )}
        </fieldset>
        {session && (
          <details>
            <summary>My recent actions</summary>
            {history.map((h, i) => (
              <p key={i} className="my-2">
                {new Date(h.created_at).toLocaleString()} · {h.action} #
                {h.subject_id} · {h.reason}
              </p>
            ))}
          </details>
        )}
      </div>
    </main>
  );
}
