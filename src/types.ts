export type JobStatus =
  | 'quote'
  | 'scheduled'
  | 'in_progress'
  | 'waiting'
  | 'completed'
  | 'invoiced'
  | 'paid'
  | 'cancelled';

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  createdAt: string;
  /** Opt out of automatic booking confirmations and reminders */
  noAutoMessages?: boolean;
  /** Private link to their customer page (app.spannr.au/my/<token>) */
  portalToken?: string;
  /** Fleet / account customer: pays on terms (e.g. 30 days end of month) and gets a monthly statement */
  account?: CustomerAccount;
}

export interface CustomerAccount {
  enabled: boolean;
  /** Days after the invoice, or 'eom' = end of the month after the invoice */
  terms: number | 'eom';
  /** Their jobs need a purchase order number */
  requirePO?: boolean;
  /** Where statements and invoices go, if not their normal email */
  billingEmail?: string;
}

export interface Vehicle {
  id: string;
  customerId: string;
  rego: string;
  make: string;
  model: string;
  year: string;
  vin: string;
  odometer: string;
  notes: string;
  /** ISO date (YYYY-MM-DD) */
  nextServiceDate?: string;
  nextServiceKm?: string;
  /** ISO date (YYYY-MM-DD) */
  regoExpiry?: string;
  /** Shown to the customer as an alert on their customer page, e.g. "Timing belt due at 150,000 km" */
  customerNote?: string;
  /** Reminders already sent (by hand or automatically): `for` is the due date it was about, so a new due date starts fresh */
  reminders?: Partial<Record<'service' | 'rego', ReminderSent>>;
}

export interface ReminderSent {
  for: string;
  sentAt: string;
  /** Job booked from the reminder */
  jobId?: string;
}

export type LineItemType = 'labour' | 'part' | 'other';

export interface LineItem {
  id: string;
  type: LineItemType;
  description: string;
  qty: number;
  /** Unit price excluding GST */
  unitPrice: number;
  /** Stock item this part came from (on-hand is reduced when the job is completed) */
  stockId?: string;
  /** Repair this line belongs to (e.g. "Front brakes"), so customers can approve repairs separately */
  repair?: string;
  /** Added from clocked time */
  timeLine?: boolean;
  /** What one cost you, ex GST (e.g. from a scanned supplier invoice) – for profit, never shown to the customer */
  cost?: number;
}

export type CheckResult = '' | 'ok' | 'attention' | 'urgent' | 'na';

/** rating = OK / Soon / Urgent / N/A; battery = battery test; measure = readings (e.g. mm per wheel) plus a rating */
export type InspectionKind = 'rating' | 'battery' | 'measure';

export interface BatteryTest {
  volts?: number | null;
  /** Cold cranking amps measured by the tester */
  cca?: number | null;
  /** Battery's rated CCA (on the label) */
  rated?: number | null;
}

export interface InspectionTemplateItem {
  label: string;
  kind: InspectionKind;
  unit?: string;
  /** Where readings are taken, e.g. ['L', 'R'] or ['FL', 'FR', 'RL', 'RR'] */
  positions?: string[];
  /** Readings below these set the rating automatically */
  thresholds?: { urgentBelow?: number; soonBelow?: number };
}

export interface CheckItem {
  id: string;
  label: string;
  result: CheckResult;
  note: string;
  kind?: InspectionKind;
  unit?: string;
  positions?: string[];
  thresholds?: InspectionTemplateItem['thresholds'];
  readings?: Record<string, number | null>;
  battery?: BatteryTest;
  /** Rear brakes: disc pads or drum shoes (shoes wear down much further before they're due) */
  brakeType?: 'pads' | 'shoes';
}

export type PaymentMethod = '' | 'cash' | 'card' | 'transfer' | 'other';

export interface TimeEntry {
  id: string;
  userId: string;
  start: string;
  /** Missing while the clock is running */
  end?: string;
}

export interface Job {
  id: string;
  number: number;
  customerId: string;
  vehicleId: string;
  status: JobStatus;
  title: string;
  description: string;
  siteAddress: string;
  /** ISO string, empty when unscheduled */
  scheduledStart: string;
  durationMins: number;
  odometer: string;
  lineItems: LineItem[];
  workNotes: string;
  createdAt: string;
  invoicedAt: string;
  paidAt: string;
  checklist?: CheckItem[];
  paymentMethod?: PaymentMethod;
  /** Customer sign-off, PNG data URL */
  signature?: string;
  signedName?: string;
  signedAt?: string;
  /** Where the work happens. Missing = 'onsite' (mobile). */
  location?: JobLocation;
  /** User id of the assigned technician */
  assignedTo?: string;
  keyTag?: string;
  droppedOffAt?: string;
  promisedAt?: string;
  /** When "Book job" was pressed – the confirmation text goes straight away. Cleared if the time changes. */
  bookedAt?: string;
  /** When the mechanic pressed "Arrived" at the customer's place */
  arrivedAt?: string;
  /** What was ordered from the supplier for this job (so it gets added to the invoice) */
  partsOrdered?: string;
  /** The office has added those parts to the invoice */
  partsOrderedAdded?: boolean;
  /** Supplier invoices a technician scanned, waiting for the office to add to the bill */
  /** What the customer last approved (shown to the technician) */
  approvedWork?: { at: string; repairs: string[] };
  /** When the customer would like the job done (picked when approving the quote), YYYY-MM-DD */
  preferredDate?: string;
  preferredTime?: 'morning' | 'afternoon' | 'any';
  /** Repairs the technician has ticked off on the Work to do list */
  doneRepairs?: string[];
  /** Individual lines the technician has ticked off on the Work to do list */
  doneLines?: string[];
  /** Supplier invoices scanned just to record what the parts cost (ex GST) – not added to the bill */
  partsCosts?: PartsCost[];
  /** Card payment fees (Stripe + Spannr), dollars ex GST – filled in from Stripe, taken out of profit. */
  cardFees?: number;
  scannedInvoices?: import('./ai/ScanInvoice').ScannedInvoice[];
  collectedAt?: string;
  /** Time clocked on this job (technician timesheets) */
  timeEntries?: TimeEntry[];
  /** Stock has been deducted for this job's parts */
  stockDeducted?: boolean;
  /** The car's next service date was set from this (service) job */
  serviceDueSet?: boolean;
  /** Booked by the customer on the online booking page */
  bookedOnline?: boolean;
  /** Customer's reply to the booking confirmation/reminder text (Y = confirmed, C = cancel) */
  customerReply?: { answer: 'confirmed' | 'cancel'; at: string };
  /** Walk-around ids whose approved work has already been added to this job */
  appliedWalkarounds?: string[];
  /** Technician's job checklist (from a template) */
  tasks?: JobTask[];
  tasksTemplate?: string;
  /** Set when a technician marks the job finished */
  finishedAt?: string;
  finishedBy?: string;
  /** Checklist amounts (e.g. oil litres) already added to the invoice lines */
  taskLinesAdded?: boolean;
  /** Brought in from another system (e.g. 'ServiceM8'); automatic messages ignore these jobs */
  imported?: string;
  /** Source system's id, so the same job is never imported twice */
  importKey?: string;
  /** Customer's purchase order number (fleet / account customers) */
  poNumber?: string;
}

export type JobLocation = 'onsite' | 'workshop';

/** Field types for job checklists filled in by technicians. */
export type TaskFieldType = 'check' | 'yesno' | 'number' | 'text' | 'choice';

export interface TaskTemplateItem {
  id: string;
  label: string;
  type: TaskFieldType;
  /** e.g. "L", "mm", "km" for number fields */
  unit?: string;
  /** Options for choice fields */
  options?: string[];
  required?: boolean;
  /** Number fields: add the amount to the invoice as a part (qty = value) when the job is finished */
  invoice?: { description: string; unitPrice: number };
  /** Number fields: copy the value to the job/vehicle odometer */
  mapsTo?: 'odometer';
}

export interface JobTemplate {
  id: string;
  name: string;
  items: TaskTemplateItem[];
}

export interface JobTask extends TaskTemplateItem {
  value: string | number | boolean | null;
  note?: string;
  /** What this car had last time, e.g. "4.5" (shown as a hint) */
  last?: string;
}
export type BusinessType = 'mobile' | 'workshop' | 'both';

/** A saved price-list entry: a single item, or a package of several lines (e.g. "Logbook service – 4cyl"). */
export interface BookingService {
  id: string;
  name: string;
  durationMins: number;
  description?: string;
  /** Price-list item whose lines are added to the job (and give the "from" price) */
  catalogId?: string;
  showPrice?: boolean;
}

export interface BookingSettings {
  enabled: boolean;
  intro?: string;
  services: BookingService[];
  /** 0 = Sunday … 6 = Saturday */
  days: number[];
  startTime: string;
  endTime: string;
  slotMins: number;
  leadHours: number;
  maxDaysAhead: number;
  /** Jobs that can be booked at the same time */
  capacity: number;
  /** Leave time to drive between jobs (and busy times) when offering times online */
  travel?: BookingTravel;
}

export interface BookingTravel {
  enabled: boolean;
  /** Where the day starts from (home or base) */
  homeAddress: string;
  /** Opening time is when you leave home, so the drive to the first job comes out of the day */
  fromHome: boolean;
  /** Minutes to allow when a drive can't be worked out (no address, or the map service is down) */
  fallbackMins: number;
}

/** Time you're not available for jobs (another job, appointments, a shift elsewhere). */
export interface TimeOff {
  id: string;
  /** ISO date-times */
  start: string;
  end: string;
  title: string;
  /** Where you'll be, so drive times to and from jobs can be worked out */
  address?: string;
}

export interface StockItem {
  id: string;
  name: string;
  partNumber: string;
  supplier: string;
  /** Cost price ex GST */
  cost: number;
  /** Sell price ex GST */
  price: number;
  onHand: number;
  /** Warn when on hand drops to this or below */
  reorderAt: number;
  location?: string;
  notes?: string;
}

export interface PurchaseOrderLine {
  stockId?: string;
  description: string;
  partNumber?: string;
  qty: number;
  /** Cost ex GST */
  cost: number;
}

export interface PurchaseOrder {
  id: string;
  number: number;
  supplier: string;
  status: 'draft' | 'ordered' | 'received' | 'cancelled';
  lines: PurchaseOrderLine[];
  notes: string;
  createdAt: string;
  orderedAt?: string;
  receivedAt?: string;
  /** Job the parts are for (optional) */
  jobId?: string;
}

export interface CatalogItem {
  id: string;
  name: string;
  lines: Omit<LineItem, 'id'>[];
}

export interface Photo {
  id: string;
  jobId: string;
  /** Missing on devices that haven't downloaded the photo yet. */
  blob?: Blob;
  /** Path in cloud storage once uploaded. */
  remotePath?: string;
  caption: string;
  createdAt: string;
}

export interface Settings {
  id: 'settings';
  businessName: string;
  abn: string;
  phone: string;
  email: string;
  address: string;
  website: string;
  logo: string; // data URL
  bankName: string;
  /** Type and show line prices including GST (stored ex GST, GST worked out as usual) */
  pricesIncGst?: boolean;
  /** Reports: % of profit to put aside for income tax when working out what can be transferred out */
  taxSetAside?: number;
  /** false = no email when a customer texts back (push notification only). */
  replyEmails?: boolean;
  /** Invoices ask for bank transfer first (card is the backup) */
  preferBankTransfer?: boolean;
  bsb: string;
  accountNumber: string;
  accountName: string;
  labourRate: number;
  gstRegistered: boolean;
  paymentTermsDays: number;
  nextJobNumber: number;
  invoiceFooter: string;
  quoteFooter: string;
  /** Vehicle inspection items (plain strings are rating items, kept for older saved settings) */
  checklistTemplate: (string | InspectionTemplateItem)[];
  serviceIntervalMonths: number;
  serviceIntervalKm: number;
  reminderMessage: string;
  businessType: BusinessType;
  readyMessage: string;
  /** Terms & conditions customers agree to when signing. Placeholders: {business} {days} */
  terms: string;
  /** Brand colour (hex) for documents, customer pages and Stripe invoices */
  brandColor?: string;
  /** Job checklist templates for technicians (defaults used when missing) */
  jobTemplates?: JobTemplate[];
  /** Saved "work done" wording, one per kind of job */
  workNoteTemplates?: WorkNoteTemplate[];
  /** Parts ordering sites for the "Order parts" buttons (Repco Navigator Pro, Burson EzyParts…) */
  partsSuppliers?: PartsSupplier[];
  /** IANA time zone used for message times and quiet hours, e.g. "Australia/Sydney" */
  timezone?: string;
  /** Online booking page (app.spannr.au/book/<slug>) */
  booking?: BookingSettings;
  /** Busy times that aren't jobs – shown in the schedule and never offered for online booking */
  timeOff?: TimeOff[];
  /** Automatic booking confirmations and reminders (sent by the server) */
  notify?: NotifySettings;
  /** Getting-started checklist on the dashboard */
  onboarding?: { hidden?: boolean; done?: Record<string, boolean> };
}

export interface PartsSupplier { id: string; name: string; url: string }

export interface WorkNoteTemplate {
  id: string;
  name: string;
  /** Comma-separated words; a job mentioning one gets this template */
  keywords?: string;
  text: string;
}

export interface NotifySettings {
  confirmEnabled: boolean;
  reminderEnabled: boolean;
  /** Hours before the booking to send the reminder */
  reminderHours: number;
  sms: boolean;
  email: boolean;
  /** When automatic messages were switched on (ms); earlier bookings aren't confirmed */
  enabledAt: number;
  confirmTemplate: string;
  reminderTemplate: string;
  /** Text/email a paid-invoice receipt when a customer pays by card (default on) */
  receiptEnabled?: boolean;
  /** Automatic reminders for unpaid invoices */
  payReminders?: { enabled: boolean; firstDays: number; secondDays: number; enabledAt?: number };
  /** One reminder text if a sent quote hasn't been answered after `days` */
  quoteFollowUp?: { enabled: boolean; days: number; enabledAt?: number };
  /** Google review request after a paid job */
  reviews?: { enabled: boolean; url: string; delayHours: number; enabledAt?: number };
  /** Once per customer, the day after a paid job: a text with the link to their own customer page */
  portalWelcome?: { enabled: boolean; enabledAt?: number };
  /** Automatic "your car is due for a service" texts */
  serviceReminders?: { enabled: boolean; daysBefore: number };
}

export interface PartsCost {
  id: string;
  at: string;
  supplier: string;
  invoiceNumber?: string;
  /** What the parts cost, ex GST */
  total: number;
}
