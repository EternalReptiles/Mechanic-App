import { supabase } from '../cloud/supabase';
import { db, removeRecords } from '../db';
import type { Customer, Vehicle } from '../types';

const digits = (s = '') => s.replace(/\D/g, '').replace(/^61/, '0');
const regoKey = (s = '') => s.replace(/\s+/g, '').toUpperCase();
const nameKey = (s = '') => s.toLowerCase().replace(/[^a-z]/g, '');

/** Other customers that look like the same person: same mobile, same email or same name. */
export function likelySame(c: Customer, all: Customer[]): Customer[] {
  return all.filter((o) => o.id !== c.id && (
    (digits(c.phone).length >= 8 && digits(o.phone) === digits(c.phone)) ||
    (!!c.email.trim() && o.email.trim().toLowerCase() === c.email.trim().toLowerCase()) ||
    (nameKey(c.name).length >= 4 && nameKey(o.name) === nameKey(c.name))
  ));
}

/** Blank fields on `keep` are filled from `other`; nothing on `keep` is overwritten. */
function fill<T extends object>(keep: T, other: T): T {
  const out = { ...keep } as Record<string, unknown>;
  for (const [k, v] of Object.entries(other)) {
    const cur = out[k];
    if ((cur === undefined || cur === null || cur === '') && v !== undefined && v !== null && v !== '') out[k] = v;
  }
  return out as T;
}

/**
 * Moves everything from `fromId` into `keep`: their cars and jobs, their texts and saved card,
 * any details `keep` is missing, and their notes. Cars with the same rego become one car.
 * Then `fromId` is deleted. Returns the updated `keep`.
 */
export async function mergeCustomers(businessId: string, keep: Customer, fromId: string): Promise<Customer> {
  const from = await db.customers.get(fromId);
  if (!from) throw new Error('That customer no longer exists.');

  // Server first: if this fails (e.g. offline) nothing has changed yet.
  const { error } = await supabase.rpc('merge_customer_refs', { bid: businessId, p_from: fromId, p_to: keep.id });
  if (error) throw new Error(`Couldn't merge – ${error.message}. Check you have signal and try again.`);

  const merged: Customer = {
    ...fill(keep, from),
    notes: [keep.notes.trim(), from.notes.trim()].filter((n, i, a) => n && a.indexOf(n) === i).join('\n'),
    portalToken: keep.portalToken || from.portalToken,
    noAutoMessages: keep.noAutoMessages || from.noAutoMessages,
  };

  const keepCars = await db.vehicles.where('customerId').equals(keep.id).toArray();
  const fromCars = await db.vehicles.where('customerId').equals(fromId).toArray();
  const carSwap = new Map<string, string>(); // a duplicate car's id → the car it became
  const carsToSave: Vehicle[] = [];
  const updatedKeep = new Map(keepCars.map((v) => [v.id, v]));
  for (const v of fromCars) {
    const same = regoKey(v.rego) && [...updatedKeep.values()].find((k) => regoKey(k.rego) === regoKey(v.rego));
    if (same) {
      const joined = fill(same, v);
      updatedKeep.set(same.id, joined);
      carSwap.set(v.id, same.id);
    } else {
      carsToSave.push({ ...v, customerId: keep.id });
    }
  }
  const jobs = await db.jobs.where('customerId').equals(fromId).toArray();

  await db.transaction('rw', db.customers, db.vehicles, db.jobs, async () => {
    await db.customers.put(merged);
    await db.vehicles.bulkPut([...carsToSave, ...[...updatedKeep.values()].filter((v) => keepCars.some((k) => k.id === v.id && k !== v))]);
    await db.jobs.bulkPut(jobs.map((j) => ({ ...j, customerId: keep.id, vehicleId: carSwap.get(j.vehicleId) ?? j.vehicleId })));
  });
  await removeRecords('vehicles', [...carSwap.keys()]);
  await removeRecords('customers', [fromId]);
  return merged;
}
