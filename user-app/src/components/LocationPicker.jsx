import React, { useState, useEffect, useRef } from 'react';
import { MapContainer, TileLayer, Marker, useMapEvents, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Search, MapPin, LocateFixed, Loader2, X } from 'lucide-react';
import { Input, Button, cn } from '../ui';

import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';

L.Marker.prototype.options.icon = L.icon({
    iconUrl: markerIcon, shadowUrl: markerShadow, iconSize: [25, 41], iconAnchor: [12, 41]
});

const NOMINATIM = 'https://nominatim.openstreetmap.org';
const DEFAULT_CENTER = [20.5937, 78.9629]; // centre of India, a neutral default rather than a real pin
const DEFAULT_ZOOM = 4;

// MapContainer only honours center/zoom on first mount, so later changes are pushed here.
const ViewSync = ({ position, zoom }) => {
    const map = useMap();
    useEffect(() => {
        map.setView(position, zoom, { animate: true });
        const t = setTimeout(() => map.invalidateSize(), 150);
        return () => clearTimeout(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [position[0], position[1], zoom]);
    return null;
};

const Pin = ({ position, onMove }) => {
    useMapEvents({ click: (e) => onMove([e.latlng.lat, e.latlng.lng]) });
    return <Marker position={position} draggable
        eventHandlers={{ dragend: (e) => { const p = e.target.getLatLng(); onMove([p.lat, p.lng]); } }} />;
};

const PlaceFirstPin = ({ onPlace }) => {
    useMapEvents({ click: (e) => onPlace([e.latlng.lat, e.latlng.lng]) });
    return null;
};

// Nominatim names the city differently by settlement size. In India `county` is the
// tehsil, usually a better answer than the nearest village.
const cityFrom = (addr = {}) =>
    addr.city || addr.town || addr.municipality || addr.county || addr.village || addr.state_district || addr.state || '';

/**
 * Address search plus a draggable pin.
 * value: { lat, lng, address, city } | null
 */
const LocationPicker = ({ value, onChange, placeholder = 'Search an address or area…', mapClassName = 'h-56' }) => {
    const [query, setQuery] = useState('');
    const [suggestions, setSuggestions] = useState([]);
    const [searching, setSearching] = useState(false);
    const [open, setOpen] = useState(false);
    const [highlight, setHighlight] = useState(-1);
    const [resolving, setResolving] = useState(false);
    const [zoom, setZoom] = useState(value ? 15 : DEFAULT_ZOOM);
    const debounce = useRef(null);
    const skipSearch = useRef(false);

    const position = value ? [value.lat, value.lng] : null;
    const effectiveZoom = position && zoom === DEFAULT_ZOOM ? 14 : zoom;

    useEffect(() => {
        if (skipSearch.current) { skipSearch.current = false; return; }
        clearTimeout(debounce.current);
        if (query.trim().length < 3) return;
        debounce.current = setTimeout(async () => {
            setSearching(true);
            try {
                const res = await fetch(`${NOMINATIM}/search?format=json&limit=5&addressdetails=1&q=${encodeURIComponent(query)}`);
                const data = await res.json();
                setSuggestions(Array.isArray(data) ? data : []);
                setHighlight(-1);
                setOpen(true);
            } catch {
                setSuggestions([]);
            } finally {
                setSearching(false);
            }
        }, 500);
        return () => clearTimeout(debounce.current);
    }, [query]);

    const selection = useRef(0);
    const placeAt = async (pos) => {
        const version = ++selection.current;
        setZoom(z => Math.max(z, 15));
        onChange({ lat: pos[0], lng: pos[1], address: '', city: '' });
        setResolving(true);
        try {
            const res = await fetch(`${NOMINATIM}/reverse?format=json&lat=${pos[0]}&lon=${pos[1]}`);
            const data = await res.json();
            if (version !== selection.current) return;
            onChange({ lat: pos[0], lng: pos[1], address: data?.display_name || `${pos[0].toFixed(5)}, ${pos[1].toFixed(5)}`, city: cityFrom(data?.address) });
        } catch {
            if (version !== selection.current) return;
            onChange({ lat: pos[0], lng: pos[1], address: `${pos[0].toFixed(5)}, ${pos[1].toFixed(5)}`, city: '' });
        } finally {
            if (version === selection.current) setResolving(false);
        }
    };

    const choose = (s) => {
        selection.current++;
        setResolving(false);
        setZoom(15);
        onChange({ lat: parseFloat(s.lat), lng: parseFloat(s.lon), address: s.display_name, city: cityFrom(s.address) });
        skipSearch.current = true;
        setQuery(s.display_name);
        setSuggestions([]);
        setOpen(false);
        setHighlight(-1);
    };

    // Arrow keys move through the list, Enter picks. Enter must never submit the form.
    const onKeyDown = (e) => {
        const listOpen = open && suggestions.length > 0;
        if (e.key === 'ArrowDown' && listOpen) { e.preventDefault(); setHighlight(h => (h + 1) % suggestions.length); }
        else if (e.key === 'ArrowUp' && listOpen) { e.preventDefault(); setHighlight(h => (h <= 0 ? suggestions.length - 1 : h - 1)); }
        else if (e.key === 'Enter') { e.preventDefault(); if (listOpen) choose(suggestions[Math.max(0, highlight)]); }
        else if (e.key === 'Escape' && listOpen) { e.preventDefault(); setOpen(false); }
    };

    return (
        <div className="flex flex-col gap-3">
            <div className="flex gap-2">
                <div className="relative flex-1">
                    <Input
                        icon={Search}
                        placeholder={placeholder}
                        value={query}
                        onChange={(e) => { setQuery(e.target.value); if (e.target.value.trim().length < 3) setSuggestions([]); }}
                        onFocus={() => suggestions.length > 0 && setOpen(true)}
                        onBlur={() => setOpen(false)}
                        onKeyDown={onKeyDown}
                        role="combobox"
                        aria-expanded={open && suggestions.length > 0}
                        aria-autocomplete="list"
                        aria-label="Search location"
                        right={searching
                            ? <Loader2 size={16} className="text-slate-400 animate-spin mr-2" />
                            : query && (
                                <button type="button" aria-label="Clear search" onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => { setQuery(''); setSuggestions([]); setOpen(false); }}
                                    className="h-8 w-8 rounded-lg grid place-items-center text-slate-400 hover:text-slate-700">
                                    <X size={15} />
                                </button>
                            )}
                    />
                    {open && suggestions.length > 0 && (
                        <ul role="listbox" className="absolute z-[1000] mt-1 w-full bg-white rounded-xl border border-line shadow-lg p-1">
                            {suggestions.map((s, i) => (
                                <li key={s.place_id} role="option" aria-selected={i === highlight}>
                                    {/* preventDefault on mousedown keeps focus in the box so the list
                                        doesn't close before a real (100–200 ms) tap completes. */}
                                    <button type="button" tabIndex={-1}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() => choose(s)}
                                        onMouseEnter={() => setHighlight(i)}
                                        className={cn('w-full flex items-start gap-2 px-3 py-2.5 rounded-lg text-left text-sm text-slate-700',
                                            i === highlight ? 'bg-slate-100' : 'hover:bg-slate-100')}>
                                        <MapPin size={15} className="text-slate-400 mt-0.5 shrink-0" />
                                        <span className="leading-snug line-clamp-2">{s.display_name}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <Button variant="secondary" className="shrink-0 px-3" aria-label="Use my current location"
                    onClick={() => navigator.geolocation?.getCurrentPosition((p) => placeAt([p.coords.latitude, p.coords.longitude]))}>
                    <LocateFixed size={17} />
                </Button>
            </div>

            <div className={cn('w-full rounded-xl overflow-hidden border border-line relative z-0', mapClassName)}>
                <MapContainer center={position || DEFAULT_CENTER} zoom={effectiveZoom} style={{ height: '100%', width: '100%' }}>
                    <ViewSync position={position || DEFAULT_CENTER} zoom={effectiveZoom} />
                    <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="&copy; OpenStreetMap" />
                    {position ? <Pin position={position} onMove={placeAt} /> : <PlaceFirstPin onPlace={placeAt} />}
                </MapContainer>
            </div>

            <p className="text-sm text-slate-600 flex items-start gap-2">
                <MapPin size={15} className={cn('mt-0.5 shrink-0', position ? 'text-brand-600' : 'text-slate-300')} />
                {position
                    ? <span>{resolving ? 'Looking up the address…' : value.address}<span className="block text-xs text-slate-400 tabular mt-0.5">Drag the pin to adjust</span></span>
                    : <span>Search, use your location, or tap the map.</span>}
            </p>
        </div>
    );
};

export default LocationPicker;
