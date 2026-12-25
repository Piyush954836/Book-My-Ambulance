import React, { useState, useEffect, lazy, Suspense } from 'react';
import { Ambulance, CalendarClock, MapPin, Siren, ChevronRight, ShieldCheck, Phone, Loader2, AlertTriangle, History as HistoryIcon } from 'lucide-react';
import { api, errorText, showcase } from '../api';
import { COMPLAINT_ICONS, WHO, SEVERITY, telHref } from '../constants';
import { Button, Input, Field, Select, Switch, Choice, Notice, Skeleton, Screen, BottomBar } from '../ui';

const LocationPicker = lazy(() => import('../components/LocationPicker'));

const Block = ({ title, children, hint }) => (
  <section className="flex flex-col gap-2.5">
    <div>
      <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      {hint && <p className="text-xs text-slate-500 mt-0.5">{hint}</p>}
    </div>
    {children}
  </section>
);

/**
 * One screen. The only thing that must be known before an ambulance can move is
 * where to send it; everything else is optional and can be added while it drives.
 */
const Booking = ({ config, profile, emergencyNumber, onBooked, onOpenHistory, onSchedule }) => {
  const [landmark,setLandmark]=useState('');
  const [location, setLocation] = useState(null);
  const [locating, setLocating] = useState(true);
  const [phone, setPhone] = useState(profile?.phone?.replace('+91', '') || '');
  const [who, setWho] = useState(null);
  const [complaint, setComplaint] = useState(null);
  const [severity, setSeverity] = useState(null);
  const [needsIcu, setNeedsIcu] = useState(false);
  const [patientUnknown, setPatientUnknown] = useState(false);
  const [motorVehicle, setMotorVehicle] = useState(false);
  const [details, setDetails] = useState({ name: '', age: '', notes: '', vehicle_numbers: '' });
  const [payer, setPayer] = useState('unknown');
  const [payerNote, setPayerNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Location starts resolving the instant the screen appears — it's the only thing
  // the dispatch genuinely needs, so it must never be waiting on a tap.
  useEffect(() => {
    if (!navigator.geolocation) { queueMicrotask(() => setLocating(false)); return; }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude: lat, longitude: lng } = pos.coords;
        setLocation(current=>current||{ lat, lng, address: '', city: '' });
        setLocating(false);
        try {
          const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`);
          const data = await res.json();
          setLocation(l => (l?.lat===lat&&l?.lng===lng ? { ...l, address: data?.display_name || '', city: data?.address?.city || data?.address?.town || data?.address?.county || '' } : l));
        } catch { /* an address is nice to have; the coordinates are what matter */ }
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 15000 }
    );
  }, []);

  const bystander = who === 'bystander';
  const unknownPatient = bystander && patientUnknown;
  // A bystander can't commit a stranger to a private bill, so the payer question is
  // only asked of the patient or their family.
  const askPayer = who === 'self' || who === 'family';
  const isTrauma = complaint === 'trauma';

  const book = async () => {
    setBusy(true); setError('');
    try {
      const res = await api.post('/api/public/requests', {
        patient_lat: location.lat,
        patient_lng: location.lng,
        pickup_address: [landmark.trim(),location.address].filter(Boolean).join(' · ').slice(0,500) || undefined,
        city: location.city || undefined,
        caller_phone: phone || undefined,
        complaint: complaint || undefined,
        severity: severity || undefined,
        needs_icu: needsIcu,
        relationship: who || undefined,
        patient_identified: who ? !unknownPatient : undefined,
        patient_name: (who === 'self' ? profile?.name : details.name) || undefined,
        patient_age: details.age === '' ? undefined : Number(details.age),
        notes: details.notes || undefined,
        motor_vehicle_involved: isTrauma ? motorVehicle : undefined,
        vehicle_numbers: isTrauma && details.vehicle_numbers ? details.vehicle_numbers : undefined,
        payer: askPayer ? payer : undefined,
        payer_note: askPayer && payer === 'insurance' ? payerNote || undefined : undefined
      });
      onBooked(res.data);
    } catch (err) {
      if (err.response?.data?.active_request) return onBooked(err.response.data.active_request);
      setError(errorText(err, `Unable to confirm dispatch. Please call ${emergencyNumber}.`));
      setBusy(false);
    }
  };

  return (
    <Screen className="booking pb-40">
<header className="bg-white border-b border-line">
<div className="mx-auto max-w-6xl px-4 py-3 flex items-center gap-3 flex-wrap">
<div className="flex items-center gap-2 mr-auto font-bold tracking-tight text-lg"><span className="rounded-xl bg-teal-800 p-2 text-white"><Ambulance/></span>Book My Ambulance</div>
{showcase ? <a href="/" className="text-teal-800 font-semibold">Hospital portal</a> :
<a className="inline-flex items-center gap-2 bg-rose-50 rounded-full px-4 py-2 font-semibold text-rose-800" href={telHref(emergencyNumber)}><Phone size={16}/>Call {emergencyNumber}</a>}
</div></header>
<main className="mx-auto max-w-6xl px-4">
{showcase && <p className="mt-4 rounded-lg bg-amber-50 p-3 text-amber-950">Demo only. Use fictional details. No real ambulance will be sent.</p>}
<div className="flex flex-wrap items-center justify-between gap-3 py-5 lg:py-8">
<h1 className="text-2xl lg:text-4xl tracking-tight font-bold">Request an ambulance</h1>
<div className="flex items-center gap-2">
<button className="quick" onClick={onSchedule}><CalendarClock size={17}/> Schedule a ride</button>
<button className="quick" onClick={onOpenHistory}><HistoryIcon size={17}/> History</button></div></div>
<div className="grid items-start gap-5 lg:grid-cols-[1.2fr_1fr]">
<div className="pickup-panel">
<div className="flex justify-between items-center mb-3 text-sm font-semibold text-teal-800"><span className="flex gap-2 items-center"><MapPin size={18}/> Pickup point</span>
<span role="status">{location?'Pin selected':locating?'Locating...':'Choose on map'}</span></div>
<Block title="Where should the crew meet you?"
          hint={locating ? undefined : location ? 'Drag the pin or tap the map if it isn’t exactly right.' : undefined}>
          {locating && (
            <p className="text-sm text-slate-500 flex items-center gap-2"><Loader2 size={15} className="animate-spin" /> Finding your location…</p>
          )}
          {!locating && !location && (
            <p className="text-sm text-amber-800 flex items-start gap-2">
              <AlertTriangle size={15} className="mt-0.5 shrink-0" />
              We couldn't get your location. Search for the place, or tap it on the map.
            </p>
          )}
          <Suspense fallback={<Skeleton className="h-[40vh]" />}>
            <LocationPicker value={location} onChange={setLocation} mapClassName="h-[29vh] lg:h-[36vh] min-h-48"
              placeholder="Search a landmark or address…" />
          </Suspense>
          <Field label="Pickup instructions or landmark (optional)" htmlFor="pickup-landmark" hint="Booking for someone elsewhere? Move the pin to their pickup location.">
            <Input id="pickup-landmark" value={landmark} onChange={e=>setLandmark(e.target.value)} maxLength={160} placeholder="Gate number, floor or entrance"/>
          </Field>
        </Block>

        </div>
<div className="request-info grid gap-4">
<Block title="Callback number (optional)" hint="So the ambulance crew can call you. We won't send you a code.">
          <Input id="caller-phone" type="tel" inputMode="numeric" autoComplete="tel" icon={Phone}
            placeholder="98765 43210" value={phone} aria-label="Callback number" onChange={(e) => setPhone(e.target.value)} />
        </Block>

        <Block title="What happened? (optional)" hint="Helps us pick a hospital with the right specialist. Leave it if you're not sure.">
          <Choice columns={2} value={complaint} onChange={setComplaint} label="What happened"
            options={config.complaints.map(c => ({ value: c.code, label: c.label, icon: COMPLAINT_ICONS[c.code] }))} />
          {isTrauma && (
            <Switch id="motor-vehicle" checked={motorVehicle} onCheckedChange={setMotorVehicle}
              label="A vehicle was involved (road accident)" />
          )}
          {isTrauma && motorVehicle && (
            <Notice tone="good">
              The receiving hospital can review coverage and paperwork.
            </Notice>
          )}
        </Block>

        <Block title="How bad is it?">
          <Choice value={severity} onChange={setSeverity} options={SEVERITY} label="How bad is it" />
          {severity === 'critical' && (
            <p className="text-xs text-slate-600 bg-slate-100 rounded-lg px-3 py-2.5">
              Hospital acceptance and ambulance assignment are confirmed separately.
            </p>
          )}
          <Switch id="needs-icu" checked={needsIcu} onCheckedChange={setNeedsIcu} label="Likely to need intensive care" />
        </Block>

        <Block title="Who needs the ambulance?">
          <Choice value={who} onChange={setWho} options={WHO} label="Who needs the ambulance" />
          {bystander && (
            <>
              <Notice tone="good" icon={ShieldCheck} title="Helping someone else">
                You can request help without knowing the patient's name.
              </Notice>
              <Switch id="patient-unknown" checked={patientUnknown} onCheckedChange={setPatientUnknown}
                label="I don't know who this person is" />
            </>
          )}
        </Block>

        <details className="rounded-xl border border-line bg-white group">
          <summary className="px-4 py-3.5 cursor-pointer text-sm font-medium text-slate-700 flex items-center gap-1.5 select-none">
            <ChevronRight size={15} className="transition-transform group-open:rotate-90" />
            More details for the hospital
          </summary>
          <div className="px-4 pb-4 flex flex-col gap-4">
            {!unknownPatient && (
              <div className="grid grid-cols-3 gap-3">
                <Field label="Patient name" htmlFor="d-name" className="col-span-2">
                  <Input id="d-name" value={details.name} onChange={(e) => setDetails({ ...details, name: e.target.value })}
                    placeholder={who === 'self' ? profile?.name || 'Your name' : 'If known'} />
                </Field>
                <Field label="Age" htmlFor="d-age">
                  <Input id="d-age" inputMode="numeric" value={details.age}
                    onChange={(e) => setDetails({ ...details, age: e.target.value.replace(/\D/g, '').slice(0, 3) })} />
                </Field>
              </div>
            )}
            <Field label="Anything the hospital should know" htmlFor="d-notes">
              <Input id="d-notes" maxLength={500} value={details.notes}
                onChange={(e) => setDetails({ ...details, notes: e.target.value })}
                placeholder="e.g. conscious, bleeding from the left leg" />
            </Field>
            {isTrauma && motorVehicle && (
              <Field label="Vehicle numbers, if you can see them" htmlFor="d-vehicles" hint="Helps the hospital claim under the accident scheme.">
                <Input id="d-vehicles" value={details.vehicle_numbers}
                  onChange={(e) => setDetails({ ...details, vehicle_numbers: e.target.value })} placeholder="UK07 AB 1234" />
              </Field>
            )}
            {askPayer && (
              <Field label="How will treatment be paid for?" htmlFor="d-payer"
                hint="Optional. Confirm coverage with the hospital.">
                <Select id="d-payer" value={payer} onChange={(e) => setPayer(e.target.value)}>
                  {config.payer_options.map(o => <option key={o.code} value={o.code}>{o.label}</option>)}
                </Select>
              </Field>
            )}
            {askPayer && payer === 'insurance' && (
              <Field label="Insurer or TPA" htmlFor="d-insurer">
                <Input id="d-insurer" value={payerNote} onChange={(e) => setPayerNote(e.target.value)} placeholder="e.g. Star Health" />
              </Field>
            )}
          </div>
        </details>


        <p className="text-xs text-slate-500 text-center">
          Not getting a response? Call the {config.emergency_label || 'government ambulance helpline'}{' '}
          <a href={telHref(emergencyNumber)} className="font-semibold text-red-700 underline">{emergencyNumber}</a>.
        </p>
      </div>

      </div></main>
      <BottomBar>
        <div className="flex-1 flex flex-col lg:flex-row-reverse items-center justify-between gap-1">
          <Button variant="danger" size="lg" className="w-full lg:w-80 h-14 rounded-2xl" disabled={!location || busy} onClick={book}>
            <Siren size={18} /> {busy ? 'Sending…' : 'Request ambulance'}
          </Button>
          <p className="text-xs text-slate-500 text-center mt-2">
            {error ? <span role="alert" className="text-red-700">{error} </span> : location
              ? 'After requesting, wait for driver confirmation. '
              : 'Select the pickup point. '}
            <a className="font-semibold underline text-red-700" href={telHref(emergencyNumber)}>Call {emergencyNumber}</a>
          </p>
        </div>
      </BottomBar>
    </Screen>
  );
};

export default Booking;
