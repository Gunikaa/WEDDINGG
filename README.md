# Pooja & Karn – Our Wedding Memories

A complete royal Indian wedding photo gallery built with **HTML5**, **CSS3**, **Vanilla JavaScript**, **Node.js**, and **Express.js**.

- **Wedding Dates:** 20–21 November 2026
- **Venue:** Taj Jai Mahal Palace, Jaipur
- **Photo Storage:** Local filesystem (`/uploads`)
- **Database:** Local JSON files (`/data/albums.json`, `/data/photos.json`, `/data/settings.json`)

*(Zero external databases, zero Firebase, zero Cloudinary, zero SQL/Prisma.)*

---

## Default Credentials (Editable in `.env`)

- **Admin Login:** `http://localhost:3000/admin/login`
  - **Username:** `admin`
  - **Password:** `PoojaKarnAdmin2026`
- **Guest Gallery Login:** `http://localhost:3000/login`
  - **Password:** `PoojaKarn2026` *(can also be changed anytime from Admin → Gallery Settings)*

---

## Quick Start on Windows

### Option 1: Double-click `start.bat`
Just double-click `start.bat` inside the project folder. It opens `http://localhost:3000` in your browser and starts the Node.js server.

### Option 2: PowerShell / Command Prompt
```powershell
npm install
npm start
```
Then open **http://localhost:3000**.

---

## Website Routes

- `/` — Wedding Homepage (*Pooja & Karn*, *Our Wedding Story*, date & venue, *Enter Gallery* button)
- `/login` — Guest Password Login
- `/gallery` — Private Guest Gallery (Albums & Highlights)
- `/gallery/[album]` — Individual Ceremony Album (Masonry Grid, Full-Screen Zoom Lightbox, Individual & ZIP Downloads)
- `/admin/login` — Administrator Login
- `/admin/dashboard` — Admin Studio (Statistics, Bulk Uploader, Album Management, Photo Management, Gallery Settings)
