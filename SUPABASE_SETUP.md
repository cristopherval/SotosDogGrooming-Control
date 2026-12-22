# Supabase Setup — Soto's Dog Grooming

This app now stores all data in **Supabase** (online database + login + photo storage)
instead of the browser. Follow these one-time steps to connect it to your own
Supabase project. Takes ~10 minutes.

---

## 1. Create the project

1. Go to [supabase.com](https://supabase.com) → sign up / log in → **New project**.
2. Pick a name (e.g. `sotos-dog-grooming`), set a strong **database password** (save it somewhere safe), choose the region closest to you, and create the project.
3. Wait ~2 minutes for it to finish provisioning.

## 2. Get your keys

1. In the project, open **Project Settings** (gear icon) → **API**.
2. Copy the **Project URL** (looks like `https://abcdxyz.supabase.co`).
3. Copy the **anon public** key (a long string).
4. Open `js/config.js` in this app and paste both values:
   ```js
   export const SUPABASE_URL = 'https://abcdxyz.supabase.co';
   export const SUPABASE_ANON_KEY = 'paste-the-anon-public-key-here';
   ```
   > The anon key is **safe to put in the app** — it only works for logged-in users because of the security rules below.

## 3. Create the database tables + security

1. In Supabase, open **SQL Editor** → **New query**.
2. Paste **all** of the SQL below and click **Run**.

```sql
-- Tables --------------------------------------------------------------
create table clients (
  id text primary key,
  first_name text, last_name text,
  phone text,
  notes text,
  updated_at text
);

create table employees (
  id text primary key,
  full_name text not null,
  role text, phone text,
  active boolean default true,
  notes text
);

create table dogs (
  id text primary key,
  name text not null,
  breed text, color text, sex text,
  birthday date,
  client_id text references clients(id) on delete set null,
  owner_first text, owner_last text, phone text,
  employee_id text references employees(id) on delete set null,
  blade_head text, blade_body text, comb_head text, comb_body text,
  notes text, price text,
  photos jsonb default '{}'::jsonb,
  vaccines jsonb default '{}'::jsonb,
  care jsonb default '{}'::jsonb,
  pending boolean default false,
  cut_request text
);

-- "appointments" now stores walk-in VISITS: time = arrival, time_out = departure,
-- price = amount charged for that visit.
create table appointments (
  id text primary key,
  dog_id text references dogs(id) on delete cascade,
  date date,
  time text,
  time_out text,
  price text,
  employee_id text references employees(id) on delete set null,
  services jsonb default '{}'::jsonb,
  created_at text
);

create table vaccine_catalog (
  id text primary key,
  name text not null,
  months integer default 12
);

insert into vaccine_catalog (id, name, months)
values ('vax_rabies', 'Rabies', 12) on conflict (id) do nothing;

-- Security (Row Level Security): only logged-in users can read/write -----
alter table dogs enable row level security;
alter table clients enable row level security;
alter table employees enable row level security;
alter table appointments enable row level security;
alter table vaccine_catalog enable row level security;

create policy "auth full access" on dogs            for all to authenticated using (true) with check (true);
create policy "auth full access" on clients         for all to authenticated using (true) with check (true);
create policy "auth full access" on employees       for all to authenticated using (true) with check (true);
create policy "auth full access" on appointments    for all to authenticated using (true) with check (true);
create policy "auth full access" on vaccine_catalog for all to authenticated using (true) with check (true);
```

> **Already created the tables in an earlier version?** Don't re-run the block
> above. Instead, just add the new columns. The dog **price** and the visit
> **time_out** (departure) + **price** (amount charged) columns are all that's
> new (photos reuse the existing `photos` column):
> ```sql
> alter table dogs         add column if not exists price text;
> alter table dogs         add column if not exists care jsonb default '{}'::jsonb;
> alter table dogs         add column if not exists pending boolean default false;
> alter table dogs         add column if not exists cut_request text;
> alter table appointments add column if not exists time_out text;
> alter table appointments add column if not exists price text;
> ```
>
> The **Clients** section needs its own table plus one column on `dogs`:
> ```sql
> create table if not exists clients (
>   id text primary key,
>   first_name text, last_name text,
>   phone text,
>   notes text,
>   updated_at text
> );
> alter table dogs add column if not exists client_id text references clients(id) on delete set null;
>
> alter table clients enable row level security;
> create policy "auth full access" on clients for all to authenticated using (true) with check (true);
> ```

### Clients (`clients` table + `dogs.client_id`)

A **client** is the person; a dog belongs to one. Their name and phone live in
the `clients` table, and editing a client updates every one of their dogs at
once instead of you retyping the owner on each dog.

`dogs.owner_first`, `dogs.owner_last` and `dogs.phone` stay, as a **copy** of
the linked client that the app keeps in sync. That is what lets the dog cards,
the "sort by owner" option, the printed grooming sheet, the receipt, the visit
picker and the entrance-tablet search go on working exactly as before. A dog
with no `client_id` — anything from before this update, and any dog registered
on the tablet and not approved yet — keeps using its own owner text, so nothing
is lost while you migrate.

**Run the SQL before publishing this update.** The rule is the same as above but
matters more here: the new code sends `client_id` with every dog it saves, and
until the column exists Supabase rejects the whole row, so **no dog can be
saved**. Running the SQL first is harmless for the version the shop is using.

Then, once the update is published: open **Settings**, where a **"Link existing
owners"** card appears. Tapping it creates one client per owner already typed on
your dogs and links their dogs to them. It groups by name **and** phone number,
so two dogs carrying the same owner name but different numbers stay two separate
contacts rather than one of the numbers being thrown away. The card disappears
when there is nothing left to link.

> Dogs registered by customers on the entrance tablet do **not** create clients.
> They stay in *"New dogs to review"* as before, and the client is created (or
> matched to an existing one) when you **approve** the dog — so the public can
> never write straight into your client list.

### Routine Care checkboxes (`care` column)

The dog profile has a **Routine Care** section (paw shaving, teeth brushing,
deshedding, anal gland expression). It needs the `care` column listed above.

**Run that `alter table` BEFORE publishing the app update.** The order matters:

- **SQL first, then deploy** — correct. Adding the column changes nothing for
  the version the shop is using right now: the old code never reads or writes
  `care`, so everything keeps working normally while you deploy.
- **Deploy first, then SQL** — breaks saving. The new code sends a `care` field
  the table doesn't have yet, Supabase rejects the whole row, and **no dog can
  be saved** until the SQL runs.

The `alter table` is safe for existing data: it only adds an empty column. It
never reads, changes or deletes any dog, photo or appointment. Dogs that already
exist simply start with all the boxes unchecked.

> Why one `jsonb` column instead of one column per checkbox: same reason
> `vaccines` and `photos` are jsonb. Adding another checkbox later then becomes
> a change in the app only — no more SQL, ever.

### Entrance tablet / kiosk (`pending` + `cut_request` columns)

**Kiosk mode** turns a tablet at the shop entrance into a welcome screen for
customers: they either register a new dog or look theirs up and read its
grooming card. It needs the `pending` and `cut_request` columns above.

- `pending` — a dog registered by a customer on the tablet is saved with
  `pending = true`. It does **not** appear in the normal dog list; it shows up
  in a *"New dogs to review"* panel at the top of the Dogs screen, where the
  shop approves or deletes it. Approving just clears the flag. This keeps the
  public from writing straight into the real client list.
- `cut_request` — the customer's own words for how they want the cut
  (optional; they can always just say it in person). The groomer reads it and
  translates it into blades and combs.

Same rule as before: **run the SQL before publishing the app update.** The
columns are additive and change nothing for the version in use.

Turn kiosk mode on in **Settings → Entrance tablet**, where you also set the
4-digit PIN that leaves kiosk mode. The PIN is stored on that device only.

> The PIN keeps a curious customer out of the shop's data; it is not real
> security. For a tablet left unattended, also turn on the tablet's own lock:
> **Guided Access** on iPad (Settings → Accessibility) or **screen pinning**
> on Android. That stops someone from leaving the browser altogether.

### Finances (`expenses` + `expense_templates` tables)

The **Finances** tab adds up the price of every finished visit (income) and
the expenses you record. Income needs nothing new — it reads the visits you
already have. Expenses need two tables: run
[`supabase/finanzas.sql`](supabase/finanzas.sql) once in **SQL Editor → New
query → Run** (it is safe to run again).

Until it runs, Finances still shows income and a notice asking for this step;
the **Record expense** button stays off. Photos of frequent expenses go into
the existing `dog-photos` bucket (folder `expenses/`), so no new bucket is
needed.

### Register from the customer's phone (kiosk QR)

The kiosk always shows a QR code (bottom-right). It opens `registro.html`,
where a customer registers their dog from their own phone with the same
questions as the tablet, without logging in. Run
[`supabase/registro-qr.sql`](supabase/registro-qr.sql) once in **SQL Editor →
New query → Run** (it is safe to run again).

It gives the public page two functions and nothing else: one returns the
breed and color names already in use (for the search), the other adds one dog
with `pending = true`, so it waits in *"New dogs to review"* like a tablet
registration. No dog, owner or phone can be read from that page, and one
connection can register at most 6 dogs per hour. Until the SQL runs, the
phone page shows "We could not send it" on the last step; the tablet itself
keeps working.

## 4. Create the photo storage bucket

1. Open **Storage** → **New bucket**.
2. Name it exactly **`dog-photos`**.
3. Turn **Public bucket ON** → **Create bucket**.
   > Public means the photo URLs load directly in the app. Files have random,
   > unguessable names. Only logged-in users can *upload* or *delete* (next step).
4. Open **SQL Editor** → **New query**, paste and **Run**:

```sql
create policy "auth upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'dog-photos');
create policy "auth delete" on storage.objects
  for delete to authenticated using (bucket_id = 'dog-photos');
```

## 5. Create your shop login

1. Open **Authentication** → **Users** → **Add user** → **Create new user**.
2. Enter the **email** and **password** the shop will use to log in. Tick
   **Auto Confirm User** so it works immediately. **Create user**.
3. (Recommended) Open **Authentication** → **Providers** → **Email** and turn
   **OFF** "Enable sign-ups", so only this one account can ever exist.

## 6. Run the app

The app must be served over `http://` or `https://` (opening the file directly
with `file://` will **not** work — ES modules and login are blocked there).

**Easiest (VS Code):** install the **Live Server** extension
(by Ritwick Dey), then right-click `index.html` → **Open with Live Server**.
It opens at something like `http://127.0.0.1:5500`.

**Alternative (if you have Node):**
```
npx serve
```

Then open the local URL it gives you and **sign in** with the account from step 5.

> Once it's running, you can also **Add to Home Screen** on your phone (open the
> hosted URL there) to install it as an app.

## 7. Move your existing data to the cloud (one time)

If you already used the app before (data saved in this browser):

1. Open the app **in that same browser** and sign in.
2. Go to **Settings**. If local data is found, you'll see an **"Upload to cloud"**
   button — tap it and wait (photos upload one by one).
3. When it finishes, your dogs, employees, appointments and photos are in Supabase.
   You can verify in the Supabase dashboard under **Table Editor** and **Storage**.

---

### Notes
- **Online-only:** the app needs an internet connection to load and save. The app
  screen itself still loads offline (cached), but data won't.
- **Multiple devices:** everyone who logs in with the shop account sees the same
  data. A device sees another's changes after a reload.
- **Backups:** Settings → *Export Backup* downloads a full JSON copy any time.
