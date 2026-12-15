import { useEffect, useRef, useState } from "react";
import {
  Crosshair,
  ExternalLink,
  ImagePlus,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import Droplets from "./Droplets";
import { inputClass, labelClass, secondaryButton } from "./formStyles";
import { api, uploadLocationPhoto } from "../api";
import {
  currentPosition,
  directionsLink,
  looksLikeMapsLink,
  mapsLink,
  parseLocation,
} from "../location";

const PRESETS = ["Business", "Home", "Office", "Site"];

// All the places we visit for a customer — home, business, a site — each
// labelled, with map details and a photo or two of the building so an agent
// knows exactly where to go. Replaces the old single-location card.
export default function CustomerLocations({ customer }) {
  const [locations, setLocations] = useState(null); // null = loading
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState(null);

  useEffect(() => {
    let live = true;
    api(`/locations?customerId=${customer.id}`)
      .then((r) => live && setLocations(r.locations))
      .catch(() => live && setLocations([]));
    return () => {
      live = false;
    };
  }, [customer.id]);

  function replace(loc) {
    setLocations((list) => list.map((l) => (l.id === loc.id ? loc : l)));
  }

  async function create(fields) {
    const loc = await api("/locations", {
      method: "POST",
      body: { customerId: customer.id, ...fields },
    });
    setLocations((list) => [...(list ?? []), loc]);
    setAdding(false);
  }
  async function edit(id, fields) {
    const loc = await api(`/locations/${id}`, { method: "PATCH", body: fields });
    replace(loc);
    setEditingId(null);
  }
  async function remove(id) {
    await api(`/locations/${id}`, { method: "DELETE" });
    setLocations((list) => list.filter((l) => l.id !== id));
  }

  return (
    <div className="rounded-xl border border-line bg-white p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">Locations</h2>
        {locations && !adding && (
          <button
            type="button"
            onClick={() => {
              setAdding(true);
              setEditingId(null);
            }}
            className="flex cursor-pointer items-center gap-1.5 text-sm text-brand transition hover:opacity-80"
          >
            <Plus className="h-4 w-4" />
            Add location
          </button>
        )}
      </div>

      {locations === null ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : (
        <div className="flex flex-col gap-3">
          {locations.length === 0 && !adding && (
            <p className="text-sm text-muted">
              No locations yet. Add the customer's home, business or a site so
              agents know where to go — and a photo of the building to find it.
            </p>
          )}

          {locations.map((loc) =>
            editingId === loc.id ? (
              <LocationForm
                key={loc.id}
                initial={loc}
                customerName={customer.name}
                onCancel={() => setEditingId(null)}
                onSubmit={(fields) => edit(loc.id, fields)}
              />
            ) : (
              <LocationCard
                key={loc.id}
                loc={loc}
                customerName={customer.name}
                onEdit={() => {
                  setEditingId(loc.id);
                  setAdding(false);
                }}
                onDelete={() => remove(loc.id)}
                onChange={replace}
              />
            ),
          )}

          {adding && (
            <LocationForm
              customerName={customer.name}
              onCancel={() => setAdding(false)}
              onSubmit={create}
            />
          )}
        </div>
      )}
    </div>
  );
}

// One saved location: details, directions, photos, edit/delete.
function LocationCard({ loc, customerName, onEdit, onDelete, onChange }) {
  const [confirming, setConfirming] = useState(false);
  const place =
    loc.latitude != null && loc.longitude != null
      ? { lat: loc.latitude, lng: loc.longitude }
      : null;

  return (
    <div className="rounded-lg border border-line p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
          <div className="min-w-0">
            <p className="font-medium">
              {loc.label || "Location"}
            </p>
            {loc.address && <p className="text-sm">{loc.address}</p>}
            {loc.note && <p className="text-sm text-muted">{loc.note}</p>}
            {place && (
              <p className="text-xs text-muted">
                {place.lat.toFixed(5)}, {place.lng.toFixed(5)}
                {loc.savedBy ? ` · ${loc.savedBy}` : ""}
              </p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 gap-1">
          <button
            type="button"
            onClick={onEdit}
            aria-label="Edit location"
            title="Edit"
            className="cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-brand/10 hover:text-brand"
          >
            <Pencil className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setConfirming(true)}
            aria-label="Delete location"
            title="Delete"
            className="cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-red-50 hover:text-red-500"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      <LocationPhotos loc={loc} onChange={onChange} />

      <div className="mt-3 flex flex-wrap gap-2">
        {place && (
          <>
            <a
              href={directionsLink(place)}
              target="_blank"
              rel="noreferrer"
              className="btn-glass flex min-h-8 flex-1 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium transition sm:flex-none"
            >
              <Navigation className="h-4 w-4" />
              Directions
            </a>
            <a
              href={mapsLink(place, customerName)}
              target="_blank"
              rel="noreferrer"
              className="flex h-9 flex-1 items-center justify-center gap-2 rounded-lg border border-line px-3 text-sm transition hover:border-brand/40 hover:text-brand sm:flex-none"
            >
              <ExternalLink className="h-4 w-4" />
              Open in Maps
            </a>
          </>
        )}
      </div>

      {confirming && (
        <div className="mt-2 flex items-center gap-2 text-sm">
          <span className="flex-1">Delete this location?</span>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            className="h-8 cursor-pointer rounded-lg border border-line px-3"
          >
            Keep
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="btn-glass btn-glass-red h-8 cursor-pointer rounded-md px-3 font-medium"
          >
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

// The 1–3 building photos for a location: thumbnails, add, remove.
function LocationPhotos({ loc, onChange }) {
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const photos = loc.photos ?? [];

  async function add(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const photo = await uploadLocationPhoto(loc.id, file);
      onChange({ ...loc, photos: [...photos, photo] });
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }
  async function del(photoId) {
    try {
      await api(`/locations/${loc.id}/photos/${photoId}`, { method: "DELETE" });
      onChange({ ...loc, photos: photos.filter((p) => p.id !== photoId) });
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        {photos.map((p) => (
          <div key={p.id} className="group relative">
            <a href={p.url} target="_blank" rel="noreferrer">
              <img
                src={p.url}
                alt={p.fileName}
                className="h-16 w-16 rounded-lg border border-line object-cover"
              />
            </a>
            <button
              type="button"
              onClick={() => del(p.id)}
              aria-label="Remove photo"
              className="absolute -right-1.5 -top-1.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full bg-white text-muted shadow ring-1 ring-line transition hover:text-red-500"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
        {photos.length < 3 && (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            className="flex h-16 w-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line text-xs text-muted transition hover:border-brand/40 hover:text-brand disabled:opacity-60"
          >
            {busy ? (
              <Droplets className="h-4 w-4" />
            ) : (
              <>
                <ImagePlus className="h-4 w-4" />
                Photo
              </>
            )}
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          onChange={add}
          className="hidden"
        />
      </div>
      {error && <p className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  );
}

// Add or edit a location: label (presets + custom), where it is (GPS, a maps
// link or coordinates), address and a note.
function LocationForm({ initial, onCancel, onSubmit }) {
  const [label, setLabel] = useState(initial?.label ?? "");
  const [address, setAddress] = useState(initial?.address ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [link, setLink] = useState("");
  const [coords, setCoords] = useState(
    initial?.latitude != null && initial?.longitude != null
      ? { lat: initial.latitude, lng: initial.longitude }
      : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [gpsNote, setGpsNote] = useState("");

  async function useHere() {
    setBusy(true);
    setError("");
    setGpsNote("");
    try {
      const pos = await currentPosition();
      setCoords({ lat: pos.lat, lng: pos.lng });
      setLink("");
      setGpsNote(`Using where you are now (±${pos.accuracy} m).`);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  async function submit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    // Work out the coordinates: a typed maps link / coordinates wins, else
    // whatever GPS or the existing pin gave us.
    let at = coords;
    const typed = link.trim();
    if (typed) {
      at = parseLocation(typed);
      if (!at && looksLikeMapsLink(typed)) {
        const url = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`;
        try {
          at = await api("/location/resolve", { method: "POST", body: { url } });
        } catch (err) {
          setBusy(false);
          setError(err.message);
          return;
        }
      }
      if (!at) {
        setBusy(false);
        setError(
          "That doesn't look like a location. Paste a Google or Apple Maps link, or coordinates like 12.0561, -61.7486.",
        );
        return;
      }
    }
    try {
      await onSubmit({
        label: label.trim(),
        address: address.trim(),
        note: note.trim(),
        latitude: at?.lat ?? null,
        longitude: at?.lng ?? null,
      });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-lg border border-brand/30 bg-brand/5 p-3"
    >
      <div>
        <label className={labelClass}>
          <span>Label</span>
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Business, Home, Mr. Joseph's shop…"
            className={inputClass}
          />
        </label>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setLabel(p)}
              className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-xs transition ${
                label === p
                  ? "border-brand bg-brand/10 text-brand"
                  : "border-line text-muted hover:border-brand/40"
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      <label className={labelClass}>
        <span>
          Address <span className="font-normal text-muted">(optional)</span>
        </span>
        <input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="Grand Anse, St. George's"
          className={inputClass}
        />
      </label>

      <div>
        <div className="flex flex-wrap items-end gap-2">
          <label className={`${labelClass} flex-1`}>
            <span>
              Maps link or coordinates{" "}
              {coords && (
                <span className="font-normal text-muted">(empty = keep pin)</span>
              )}
            </span>
            <input
              value={link}
              onChange={(e) => {
                setLink(e.target.value);
                setError("");
              }}
              placeholder="12.0561, -61.7486 or a maps link"
              autoCapitalize="none"
              spellCheck="false"
              className={inputClass}
            />
          </label>
          <button
            type="button"
            onClick={useHere}
            disabled={busy}
            className="flex h-10 cursor-pointer items-center justify-center gap-2 rounded-lg border border-line px-3 text-sm transition hover:border-brand/40 hover:text-brand disabled:opacity-60"
          >
            <Crosshair className="h-4 w-4" />
            I'm here
          </button>
        </div>
        {coords && (
          <p className="mt-1 text-xs text-muted">
            Pin: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
          </p>
        )}
        {gpsNote && <p className="mt-1 text-xs text-brand">{gpsNote}</p>}
      </div>

      <label className={labelClass}>
        <span>
          Note <span className="font-normal text-muted">(optional)</span>
        </span>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Blue gate, upstairs office"
          className={inputClass}
        />
      </label>

      {error && <p className="text-sm text-red-500">{error}</p>}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={secondaryButton}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={busy}
          className="btn-glass flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-md px-4 text-sm font-medium transition disabled:opacity-60"
        >
          {busy && <Droplets className="h-4 w-4" />}
          {initial ? "Save changes" : "Add location"}
        </button>
      </div>
    </form>
  );
}
