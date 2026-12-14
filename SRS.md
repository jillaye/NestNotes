# Nest Notes App

NestNotes is a mobile phone app that keeps track of a collection of mapped gps coordinates of bluebird nest boxes for people to visit and inspect each year. They will use the app to locate, navigate to, inspect and take some notes about the condition of the bird houses, number of eggs inside, etc.

# Basic requirements

- The app will work with or without cell service: all reads and writes hit local SQLite first.
- The app requires a signed-in account (email + password) created by an admin. A **Sync** button uploads the user's notes and downloads the routes assigned to them; there is no file import or export.
- RBAC: an **Admin** manages boxes and routes on a web admin page and can delete any note; a **Birder** sees only the routes assigned to them and can delete only their own notes.

## Tech stack

See [nestnotes.md](.clinerules/nestnotes.md). Server setup (migration order, seeding boxes, promoting an admin) is in [supabase/README.md](supabase/README.md).

## Definitions

- Collection - a group of nest boxes along with information on that nest box. My initial thought is that a collection can be encapsulated into a GeoJSON file.
- Observation - generic term for notes taken on one visit to the box
- Nest Note - a log entry a user makes when they visit an intact bluebird box. It contains info about nests, eggs, chicks, etc.
- Box Note - a log entry a user makes when a bluebird box is either damaged, missing, or otherwise not available.

# Screens

## Splash screen

The first screen lists the routes (collections) assigned to the signed-in user, each with its box count, and shows a **Sync** button that uploads pending notes and downloads the assigned routes. There is no file import or export.

## Map screen

When the user selects a Collection, an in-app map screen will open and display all the nest boxes in the collection as pins/markers. The user's live GPS location will also be displayed on the map

## Nest box details (Bottom Sheet)

Tapping a nest box opens a dismissable bottom sheet over the map with info on that box. The fields on displayed are:

- Name
- GPS coordinates
- Notes - one line per date that notes were taken on that box

There shall be 2 buttons on the sheet:

1. New Observation button takes user to the Observation screen
2. Navigate to box button uses the phones default mapping application (Google Maps on Android, Apple Maps on iOS) to give the user turn-by-turn directions to the box

## Observation screen

This screen shall have the following 2 buttons:

1. "Box present Take New Note" - initiates a form for the user to take a Nest Note
2. "Box missing Take New Note" - initiates a form for the user to take a Box Note

Both types of notes will auto-populate the current date in `MM/DD/YYYY` format (while letting the user edit/backspace over it) and auto-populate the inspector's name by remembering the last entered name.

## Admin web page

A single static page (`admin/index.html`) for admins only. It shows every box on a satellite map (gray = on no route, blue = on a route) and lets the admin select boxes and assign them to a birder as a named route, then manage (delete) routes. Deleting a route removes it from phones on their next Sync; its boxes stay on the master map and on any other routes.

# Notes

Notes should be a fast, thumb-friendly form designed for outdoor use and saved locally on the device.

## Nest Note fields

The app will offer the following fields for the user to fill in:

- inspector name (text field)
- number of nests (integer)
- number of eggs (integer)
- number of chicks (integer)
- user cleaned box out (boolean)
- notes (text) here the user can place misc notes

## Box Note fields

- Check box where user can check one or more options:
  - could not find box at all
  - box gone, pole still there
  - pole/tree cut down
- notes (text) here the user can place misc notes
