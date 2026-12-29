# Thapar Transport Management System (TTMS)

TTMS handles university vehicle requests online for Thapar Institute of Engineering & Technology, Patiala: from the first request, through the approvals and the trip itself, to the meter readings and the bill.

**Live website:** https://thapar-transport-system.vercel.app

It has three parts:

| Part | Folder | What it is |
| --- | --- | --- |
| Website | `client/` | React app used by everyone |
| Server | `server/` | Node.js and Express API: trip planning, live tracking, uploads, PDF and Excel files |
| Driver app | `driver-app/` | Android app for drivers: the same website, plus location sharing while the phone is locked |

## Who uses it

| Role | What they do |
| --- | --- |
| User (faculty and staff) | Requests a vehicle, gives the driver the OTP, follows the car on the map and confirms the trip |
| Head | Approves or rejects the requests of their department |
| Registrar | Gives the final approval |
| Admin (Transport Office) | Assigns vehicles and drivers, plans shared trips, sorts out problems, and manages users, departments, vehicles, drivers, rates and reports |
| Driver | Starts and finishes trips, and records meter readings, fuel and tolls |

## How a request moves

```mermaid
flowchart LR
    U[User sends request] --> H[Head approves]
    H --> R[Registrar approves]
    R --> A[Admin assigns vehicle and driver]
    A --> T[Trip, started with the OTP]
    T --> C[Requester confirms]
    C --> D[Completed and billed]
    C -->|Problem reported| P[Admin sorts it out]
    P --> D
```

- Requests from a Head or an Admin start at the Registrar. The Registrar's own requests go straight to vehicle assignment.
- A rejected request can be corrected and sent again. It then goes through the approvals from the start.
- A request can be edited until the first person has approved it.
- The requester or the Admin can cancel a request until the car sets off. It stays in the records with its number: requests and trips are never deleted.

## Features

**Requests**
- Pickup and destination marked on a map, one way or with a return journey
- Booking for a guest, and asking to join a car that is already going the same way
- Notifications at each step

**Trips**
- One trip can carry several requests. The planner checks the route, the times and the seats, and warns when a trip on the same route is already planned.
- The driver enters each passenger's OTP at pickup, and photographs the car meter at the start and the end.
- A passenger can tell the driver "I'm ready" or "running late". The driver can mark a passenger as absent.
- An expired driving licence is shown in red before a driver is assigned.
- A vehicle or driver is taken only for the time of their trip. A car planned for next week can still go out today.

**Live tracking**
- Sharing opens 30 minutes before the trip and stops when the trip ends.
- The requester, their Head, the Registrar, the Admin and the trip's driver can see a trip. Only the Admin sees the map with all cars.
- The GPS distance is compared with the car meter, and a mismatch is marked.

**Records**
- **Admin dashboard:** what needs action now, and the trips, km, bill, fuel and tolls of today or the last 30 days
- **Export Data:** completed, approved, pending and all requests, and car trips, as an Excel file or a print, for any travel dates
- **Find TR / TP:** everything about one request or trip on one page
- **Audit Logs:** who did what and when, for every request and for the Admin's changes, with search and filters
- Both load every record, however many there are.

## Request number and trip number

| Number | What it is | When it is given |
| --- | --- | --- |
| `TR-2026-0089` | A **request**: what one person asked for | When the request is made |
| `TP-2026-0009` | A **trip**: one journey of a car, from leaving the campus to coming back | When the Admin assigns the car |

- One trip can carry several requests, and one request can have more than one trip, for example when the return is in another car or a trip was cancelled and planned again.
- Each number is given once by the database. It is never changed and never used again. The count goes on in the new year, so `0089` alone is also enough to find a request.
- Faculty and staff quote the TR number. Drivers and the office quote the TP number for anything about the car.
- **Find TR / TP** in the Admin's menu shows everything about a number: who asked, approvals, car, driver, meter photos, bill, map and every change.
- Trips from before 25 December 2026 have only a request number.

## How a trip is billed

- The bill is the car meter distance of the whole trip × the rate per km.
- A shared car is one trip with one bill. Each of its requests shows that bill, and reports count it once.
- If the Admin corrects a meter reading, the billed distance follows it.
- **Amounts in rupees are for the Admin only.** The requester confirms the distance and is never shown the bill. The database keeps bills in a table of their own, `request_bills`, that only the Admin can read.
- If no passenger travelled, the car's distance is recorded but not billed.
- The rate per km is the only price. There is no minimum, night or waiting charge. It is taken when the requester confirms the trip.

## Built with

| Part | Tools |
| --- | --- |
| Website | React 19, React Router 7, Tailwind CSS 3, Leaflet maps, Socket.IO client |
| Server | Node.js, Express 4, Socket.IO, PDFKit, ExcelJS |
| Database and sign-in | Supabase (PostgreSQL with Row Level Security, and Supabase Auth) |
| Files and photos | Cloudinary |
| Maps | OpenStreetMap tiles, Nominatim for place search, OSRM for roads |
| Driver app | Capacitor 7, with Android code for background location |
| Hosting | Vercel (website) and Render (server). Both update from the `main` branch. |

## Folders

```
thapar-transport-system/
├── client/src/
│   ├── pages/          one folder per role: user, head, registrar, admin, driver, auth, shared
│   ├── components/     maps, trips, requests, driver, notifications, layout, common
│   ├── services/       Supabase and API calls
│   └── utils/          reports, audit events, Excel and print, helpers
├── server/src/
│   ├── routes/         the API, one file per area
│   ├── services/       trip planner, tracking, uploads, PDF, Excel, audit log
│   ├── realtime/       live updates, and the job that runs every minute
│   └── middleware/     sign-in, roles, rate limits
├── driver-app/         Android app
└── database/migrations/
```

## Run it on your computer

You need Node.js 20, a Supabase project and a Cloudinary account.

**1. Get the code**

```bash
git clone https://github.com/raushan0301/thapar-transport-system.git
cd thapar-transport-system
```

**2. Set up the server.** Create `server/.env`:

```env
NODE_ENV=development
PORT=5001
FRONTEND_URL=http://localhost:3000

SUPABASE_URL=your_supabase_url
SUPABASE_ANON_KEY=your_supabase_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key

CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
```

```bash
cd server
npm install
npm run dev
```

The server is running when http://localhost:5001/api/v1/health answers.

**3. Set up the website.** Create `client/.env`:

```env
REACT_APP_SUPABASE_URL=your_supabase_url
REACT_APP_SUPABASE_ANON_KEY=your_supabase_anon_key
REACT_APP_API_BASE_URL=http://localhost:5001/api/v1
```

In a second terminal:

```bash
cd client
npm install
npm start
```

Open http://localhost:3000.

> Never commit a `.env` file. The service role key can read and change everything in the database, so it belongs only on the server, never in `client/.env`.

### Optional settings

| Setting | Where | What it does | Default |
| --- | --- | --- | --- |
| `RATE_LIMIT_MAX_REQUESTS` | server | Requests allowed in one window per signed-in person, and per network for visitors who are not signed in | 300 |
| `RATE_LIMIT_WINDOW_MS` | server | Length of that window | 15 minutes |
| `RATE_LIMIT_NETWORK_MAX` | server | Requests allowed from one network in one window. A whole campus can be one network | 30000 |
| `RATE_LIMIT_TRACKING_MAX` | server | Location uploads allowed per driver in 15 minutes | 300 |
| `MAX_FILE_SIZE` | server | Largest upload, in bytes | 5 MB |
| `ALLOWED_FILE_TYPES` | server | Accepted uploads, separated by commas | JPG, PNG, PDF |
| `GEOCODER_URL`, `GEOCODER_COUNTRY` | server | Place search service and country | Nominatim, `in` |
| `ROUTER_URL` | server | Road distance service | OSRM |
| `TRACKING_JOB` | server | `off` stops the job that runs every minute | on |
| `LOG_LEVEL` | server | How much the server writes to its log | `info` |
| `REACT_APP_MAP_TILES`, `REACT_APP_MAP_ATTRIBUTION` | client | Map pictures and their credit line | OpenStreetMap |

## Database

The changes are in `database/migrations`. The numbered files (`001` to `021`) are run in order, and each one says at the top what it does. The files without a number are older fixes.

The first tables (such as `users`, `transport_requests` and `approvals`) were made directly in Supabase, so these files alone can't build an empty database. For a new copy, first take the structure from the existing one:

```bash
pg_dump --schema-only --no-owner --schema=public "your_connection_string" > schema.sql
```

Main tables:

| Table | What it holds |
| --- | --- |
| `users`, `departments` | People, their roles, and the head of each department |
| `transport_requests`, `approvals` | Requests and every decision on them |
| `trips`, `trip_legs`, `trip_stops` | Car trips, who rides in them, and where they stop |
| `trip_expenses`, `trip_otps` | Fuel, tolls and the trip OTPs |
| `trip_locations` | GPS points of the trips |
| `vehicles`, `drivers`, `rate_settings` | Cars, drivers and rates |
| `notifications`, `attachments`, `audit_logs` | Messages, uploaded files and the audit log |

### Backups

Supabase makes no backups on its free plan, so our server makes one itself: once a day, kept for 30 days in the private storage folder `backups`. On Render's free plan the server sleeps when nobody uses the system; the backup is then made when it wakes up.

- The Admin finds them at the bottom of **Export Data**, with **Download** and **Back up now**. A backup made by hand never replaces the one of the day. Keep a copy somewhere else from time to time: if the Supabase project is lost, the backups in it are lost too.
- A backup holds every table except the GPS points. Passwords, and the photos and receipts on Cloudinary, are not in it.

**To read a backup**, press **Excel** next to it, or **Read a downloaded file** for one from your computer. It becomes an Excel file with names in place of internal ids. This happens in the browser.

**To put lost data back**, press **Put back lost data**. It compares a backup with the database, shows what is missing, and adds only what the Admin ticks. A record that exists is never changed or deleted. All of it is saved, or nothing. Users who come back have no password, so they can't sign in until they get a new one.

If the whole project is lost, or the backup is older than 30 days, turn the downloaded file into SQL and run that in Supabase's SQL editor. For users, make their logins first:

```bash
cd server
node scripts/backup-to-sql.js TTMS_backup_2026-12-29.ndjson.gz > restore.sql
```

It only adds records that are missing and never changes one that is still there. For some tables only, add `--only=transport_requests,approvals`.

## API

All addresses start with `/api/v1`. Everything except `/health`, `/public` and signing up needs a signed-in user.

| Address | For |
| --- | --- |
| `/public` | Totals on the home page |
| `/users` | Creating and deleting accounts |
| `/requests` | Approving or rejecting a request, confirming a trip or reporting a problem, approvals and expenses |
| `/trips` | Planning, starting, running and finishing trips, which vehicles are free, and cancelling a request |
| `/driver` | Trips assigned to one request only |
| `/tracking` | Location updates, live trips and the fleet map |
| `/maps` | Place search and routes |
| `/upload`, `/export`, `/analytics` | Files, PDF and Excel files, totals for the dashboards |
| `/backups` | The daily backups (Admin only) |

## Security

- The database checks every read and change with Row Level Security, so the rules hold even outside the website.
- The server checks the sign-in and the role on every protected address, and limits how many requests one person can make.
- The driver app's key can only send locations and read that driver's own schedule. It lasts 14 days.
- Audit log entries can't be changed or deleted from the website.

## Driver app

Drivers download the app from the [Driver App page](https://thapar-transport-system.vercel.app/driver-app). It opens the live website, so website changes reach drivers without a new version.

Building the app and its signing key are explained in [driver-app/README.md](driver-app/README.md).

## Check before you push

```bash
cd client
npx eslint src --ext js,jsx --max-warnings 0
npm run build
```

There are no automated tests in the repository yet.

## Developer

Designed and built by **Raushan Raj**, Computer Science & Engineering Department, Thapar Institute of Engineering & Technology, Patiala.

This is a university project, made for educational purposes.
