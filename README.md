# VelocityX

```{=html}
<p align="center">
```
`<strong>`{=html}A browser-based 3D multiplayer racing game built with
Three.js, Rapier physics, Socket.IO, Express, and
Vite.`</strong>`{=html}
```{=html}
</p>
```
```{=html}
<p align="center">
```
Race across Chamonix Alps and Pacific Rush, drive nine distinct
vehicles, create multiplayer rooms, compete with friends over LAN, and
experience dynamic environments, vehicle audio, racing HUDs, drifting,
collisions, and real-time synchronized races.
```{=html}
</p>
```

------------------------------------------------------------------------

## Table of Contents

-   [About VelocityX](#about-velocityx)
-   [Key Features](#key-features)
-   [Game Modes](#game-modes)
-   [Maps](#maps)
-   [Vehicles](#vehicles)
-   [Environment Modes](#environment-modes)
-   [Controls](#controls)
-   [Multiplayer](#multiplayer)
-   [Physics and Driving](#physics-and-driving)
-   [Graphics and Performance](#graphics-and-performance)
-   [Audio System](#audio-system)
-   [HUD and Game Interface](#hud-and-game-interface)
-   [Technology Stack](#technology-stack)
-   [Project Architecture](#project-architecture)
-   [Getting Started](#getting-started)
-   [Running VelocityX](#running-velocityx)
-   [LAN Multiplayer](#lan-multiplayer)
-   [Production Build](#production-build)
-   [Testing and CI](#testing-and-ci)
-   [Server Configuration](#server-configuration)
-   [Security and Network Validation](#security-and-network-validation)
-   [Assets and Credits](#assets-and-credits)
-   [License](#license)
-   [Development Status](#development-status)
-   [Author](#author)

------------------------------------------------------------------------

## About VelocityX

**VelocityX** is a real-time 3D racing game designed to run directly in
a modern web browser.

The project combines Three.js real-time rendering, Rapier vehicle
physics, Socket.IO multiplayer networking, an Express backend, Vite
tooling, Web Audio API-based vehicle sound, dynamic environments,
responsive controls, and synchronized multiplayer races.

VelocityX supports both solo free driving and multiplayer racing while
keeping maps, physics, vehicles, racing, networking, audio, graphics,
environment effects, and UI separated into focused systems.

------------------------------------------------------------------------

## Key Features

### Racing

-   Real-time 3D vehicle driving
-   Free Drive mode
-   Multiplayer racing
-   Race countdown
-   Lap and checkpoint tracking
-   Race progress validation
-   Wrong-way and off-route detection
-   Best-lap tracking
-   Live standings
-   Final race classification
-   DNF and winner handling

### Vehicles

-   Nine selectable vehicles
-   Individual mass, speed, and driving-force configurations
-   Vehicle-specific engine audio profiles
-   GLB vehicle models
-   First-person cockpit camera
-   Third-person chase camera
-   Headlights
-   Braking and handbrake
-   Drift system
-   Vehicle effects and collisions
-   Track recovery and reset
-   Engine start/stop behavior

### Multiplayer

-   Create Room and Join Room
-   Six-character room codes
-   Player call signs
-   Up to 8 players per room
-   Host-controlled race settings
-   Vehicle selection and ready system
-   1--5 lap races
-   Map and environment synchronization
-   Real-time vehicle pose synchronization
-   Multiplayer collision handling
-   Disconnect handling and host reassignment
-   Synchronized race loading/countdown
-   Server-assisted standings and finish validation

### Interface

-   Cinematic garage/showroom lobby
-   Map and environment selectors
-   Vehicle selection
-   Multiplayer player list
-   Motorsport HUD
-   Speedometer, gear and distance
-   Minimap
-   Optional FPS display
-   Pause/race menu
-   Graphics and audio settings
-   Desktop and mobile touch controls

------------------------------------------------------------------------

## Game Modes

### Free Drive

Explore the selected map without joining a multiplayer room. Select a
vehicle, map and environment; switch camera; recover/reset the car;
toggle headlights and engine state; and adjust graphics, FPS, minimap
and audio settings.

### Multiplayer Race

Enter a call sign, select a vehicle, create or join a room, become
ready, and compete in a synchronized race. A multiplayer race requires
the host and at least two ready players before starting.

------------------------------------------------------------------------

## Maps

### Chamonix Alps

Chamonix has dedicated map integration, surface/collision
classification, spawn logic and race-route data.

``` text
src/maps/chamonix/
├── chamonix.js
├── raceRoute.js
└── spawn.js
```

Asset:

``` text
public/assets/maps/chamonix/map.glb
```

### Pacific Rush

Pacific Rush has dedicated road/surface identification, collision
classification, safe-spawn logic and race-route data.

``` text
src/maps/pacificRush/
├── pacificRush.js
├── raceRoute.js
└── spawn.js
```

Assets:

``` text
public/assets/maps/pacific-rush/
├── pacific-rush-v7-bold.png
└── tahiti_maze.glb
```

Shared static-map optimization remains in:

``` text
src/maps/staticBatching.js
```

------------------------------------------------------------------------

## Vehicles

  Vehicle                         Mass   Configured Top Speed   Driving Force
  -------------------------- --------- ---------------------- ---------------
  Executive Sedan              1750 kg               240 km/h            8500
  Sport Sedan                  1650 kg               260 km/h           10000
  Luxury Limousine             2300 kg               220 km/h           10000
  Boxy Off-Roader              2450 kg               180 km/h           11000
  Muscle Coupe                 1850 kg               280 km/h           12500
  Retro City Car                950 kg               150 km/h            4000
  Electric Fastback            2100 kg               250 km/h           13500
  Mid-Engine Supercar          1450 kg               320 km/h           15000
  Rear-Engine Sports Coupe     1500 kg               300 km/h           13000

Vehicle configuration:

``` text
src/vehicles/vehicleConfig.js
```

Vehicle models:

``` text
public/assets/vehicles/
```

> These speeds are configured game specifications. Actual in-game
> results can vary with physics, terrain, steering, braking and
> collisions.

------------------------------------------------------------------------

## Environment Modes

VelocityX currently implements four environment modes:

-   **Day** --- bright daytime lighting and reflections.
-   **Evening** --- warm sunset-style lighting and atmospheric fog.
-   **Night** --- dark lighting, reduced reflections and fog.
-   **Snow** --- cold lighting, fog and dynamic snowfall particles.

Snow particle density is reduced on coarse-pointer/mobile devices to
improve performance.

``` text
src/environment/
├── environmentConfig.js
└── environmentManager.js
```

------------------------------------------------------------------------

## Controls

  Control               Action
  --------------------- -----------------------------
  `W` / `Arrow Up`      Accelerate
  `S` / `Arrow Down`    Brake / Reverse
  `A` / `Arrow Left`    Steer Left
  `D` / `Arrow Right`   Steer Right
  `Space`               Handbrake / Drift input
  `C`                   Switch Camera
  `T`                   Recover to Track
  `R`                   Reset Vehicle in Free Drive
  `L`                   Toggle Headlights
  `Esc`                 Open / Close Game Menu

VelocityX focuses on **first-person cockpit** and **third-person chase**
views.

Mobile touch controls are included for steering, accelerator,
brake/reverse and handbrake, with HUD actions for other supported
controls.

------------------------------------------------------------------------

## Multiplayer

VelocityX multiplayer is powered by Socket.IO.

Each room maintains the room code, host, selected map, environment, lap
count, room state, connected players, vehicles and ready states.

-   Maximum players: **8**
-   Supported laps: **1--5**
-   Current race network protocol: **Protocol 4**

Typical race lifecycle:

``` text
Lobby
  ↓
Waiting for Players
  ↓
Ready Check
  ↓
Race Loading
  ↓
Synchronized Countdown
  ↓
Race Running
  ↓
Standings / Results
  ↓
Return to Lobby
```

Networked vehicle state includes position, rotation, velocity, steering,
wheel rotation, vehicle dimensions, wheel contacts, input flags,
headlights and respawn generation.

The multiplayer implementation also includes clock synchronization,
packet sequence validation, adaptive pose transmission, remote vehicle
state handling and server-side multiplayer collision processing.

------------------------------------------------------------------------

## Physics and Driving

VelocityX uses **Rapier 3D** through `@dimforge/rapier3d-compat`.

The driving system includes rigid-body vehicle physics, wheel/controller
simulation, acceleration, braking, reverse, steering, handbrake,
drifting, surface interaction, ground contact, recovery, respawning and
collision response.

``` text
src/physics/
├── driving.js
├── roadSafety.js
└── vehiclePhysics.js

src/vehicles/
├── bodyCollision.js
├── vehicleConfig.js
├── vehicleEffects.js
└── vehicleLoader.js
```

------------------------------------------------------------------------

## Graphics and Performance

VelocityX uses Three.js/WebGL and includes:

-   Real-time 3D rendering
-   GLB environment and vehicle loading
-   Dynamic environment lighting
-   Reflections and fog
-   Snow particles
-   Texture anisotropy
-   Static-map optimization
-   Dynamic render resolution
-   Responsive canvas sizing
-   Configurable FPS limits
-   Mobile-aware rendering behavior

Render presets:

``` text
Low
Medium
High
Ultra
```

FPS options:

``` text
Uncapped
120 FPS
60 FPS
```

An optional FPS display is available in settings.

------------------------------------------------------------------------

## Audio System

VelocityX uses the Web Audio API for vehicle and gameplay audio.

Audio includes idle, petrol, sports, V8, rev and electric engine
profiles; ignition and shutdown; asphalt/off-road surface audio; wind,
skid and burnout; normal/hard/handbrake sounds; gear shifting; and minor
collision impacts.

Audio controls include:

-   Master volume
-   Engine volume
-   Effects volume

``` text
public/assets/audio/
├── lobby/
└── v3/
```

------------------------------------------------------------------------

## HUD and Game Interface

The motorsport HUD includes:

-   Current map/session
-   Speed in km/h
-   Gear
-   Distance travelled
-   Minimap
-   Race information
-   Optional FPS display

The settings/menu system includes render resolution, FPS limit, FPS
display, minimap, audio volumes, control reference and race/lobby
actions.

------------------------------------------------------------------------

## Technology Stack

### Game / Frontend

-   JavaScript ES Modules
-   Three.js
-   WebGL
-   Rapier 3D
-   Socket.IO Client
-   Web Audio API
-   HTML5
-   CSS3

### Backend

-   Node.js 24
-   Express 5
-   Socket.IO 4
-   Node HTTP server

### Tooling

-   Vite 8
-   npm
-   Nodemon
-   Git
-   GitHub
-   GitHub Actions

Major dependencies:

``` text
three
@dimforge/rapier3d-compat
socket.io
socket.io-client
express
@fontsource-variable/orbitron
@fontsource/barlow-condensed
```

------------------------------------------------------------------------

## Project Architecture

``` text
VelocityX/
│
├── .github/
│   └── workflows/
│       └── ci.yml
│
├── public/
│   └── assets/
│       ├── audio/
│       │   ├── lobby/
│       │   └── v3/
│       │       ├── collisions/
│       │       ├── engines/
│       │       ├── loops/
│       │       ├── transmission/
│       │       └── tyres/
│       ├── branding/
│       ├── maps/
│       │   ├── chamonix/
│       │   │   └── map.glb
│       │   └── pacific-rush/
│       │       ├── pacific-rush-v7-bold.png
│       │       └── tahiti_maze.glb
│       └── vehicles/
│           ├── CREDITS.txt
│           └── *.glb
│
├── server/
│   ├── index.js
│   └── raceEvents.js
│
├── src/
│   ├── audio/
│   │   ├── audioEngine.js
│   │   └── lobbyAudio.js
│   ├── camera/
│   │   └── cockpit.js
│   ├── environment/
│   │   ├── environmentConfig.js
│   │   └── environmentManager.js
│   ├── game/
│   │   └── main.js
│   ├── graphics/
│   │   └── ultraGraphics.js
│   ├── maps/
│   │   ├── chamonix/
│   │   │   ├── chamonix.js
│   │   │   ├── raceRoute.js
│   │   │   └── spawn.js
│   │   ├── pacificRush/
│   │   │   ├── pacificRush.js
│   │   │   ├── raceRoute.js
│   │   │   └── spawn.js
│   │   └── staticBatching.js
│   ├── multiplayer/
│   │   ├── lobby.js
│   │   ├── networkRace.js
│   │   ├── networkSync.js
│   │   ├── poseCodec.js
│   │   ├── showroom.js
│   │   └── socket.js
│   ├── physics/
│   │   ├── driving.js
│   │   ├── roadSafety.js
│   │   └── vehiclePhysics.js
│   ├── racing/
│   │   └── raceManager.js
│   ├── styles/
│   │   ├── lobby.css
│   │   ├── mobile.css
│   │   └── typography.css
│   ├── ui/
│   │   └── motorsportHUD.js
│   └── vehicles/
│       ├── bodyCollision.js
│       ├── vehicleConfig.js
│       ├── vehicleEffects.js
│       └── vehicleLoader.js
│
├── .gitignore
├── index.html
├── LICENSE
├── package.json
├── package-lock.json
└── THIRD_PARTY_LICENSES.md
```

  -----------------------------------------------------------------------
  Directory                           Responsibility
  ----------------------------------- -----------------------------------
  `src/game/`                         Game bootstrap/orchestration

  `src/maps/`                         Map-specific runtime logic and
                                      shared optimization

  `src/physics/`                      Driving and physics

  `src/vehicles/`                     Vehicle loading, configuration,
                                      collisions and effects

  `src/camera/`                       Camera/cockpit systems

  `src/racing/`                       Shared race management

  `src/multiplayer/`                  Lobby and real-time networking

  `src/environment/`                  Lighting, fog and environment
                                      effects

  `src/audio/`                        Vehicle/lobby audio

  `src/ui/`                           Motorsport HUD

  `src/graphics/`                     Rendering enhancements

  `src/styles/`                       Game/lobby/mobile styles

  `server/`                           Multiplayer backend

  `public/assets/`                    Static maps, vehicles, audio and
                                      branding
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## Getting Started

### Requirements

-   Node.js **24.x**
-   npm
-   Git
-   Modern WebGL-capable browser

### Clone

``` bash
git clone https://github.com/KeerthiVasan11411/VelocityX.git
cd VelocityX
```

### Install Dependencies

``` bash
npm install
```

or, for a clean lockfile-based installation:

``` bash
npm ci
```

------------------------------------------------------------------------

## Running VelocityX

### Frontend Development Server

``` bash
npm run dev
```

Vite runs with `--host 0.0.0.0`, allowing LAN/mobile testing.

### Multiplayer Server

In another terminal:

``` bash
npm run server
```

Development mode with automatic restart:

``` bash
npm run server:dev
```

The backend defaults to **port 3000**.

------------------------------------------------------------------------

## LAN Multiplayer

1.  Connect the devices to the same local network.
2.  Start the Vite frontend.
3.  Start the multiplayer server.
4.  Find the host computer's local IPv4 address.
5.  Open the game from the other device using the host's Vite address.
6.  Create a multiplayer room.
7.  Join with the generated room code.
8.  Select vehicles and become ready.
9.  Start the race from the host.

On Windows, find the IPv4 address with:

``` powershell
ipconfig
```

> Windows Firewall may need to allow Node.js/Vite on the private
> network.

------------------------------------------------------------------------

## Production Build

Build:

``` bash
npm run build
```

Production output:

``` text
dist/
```

Preview:

``` bash
npm run preview
```

The Express backend serves the production `dist/` directory.

------------------------------------------------------------------------

## Testing and CI

Local syntax validation:

``` bash
npm test
```

Current validation checks:

``` text
node --check server/index.js
node --check src/game/main.js
```

Production validation:

``` bash
npm run build
```

GitHub Actions workflow:

``` text
.github/workflows/ci.yml
```

It runs on pushes to `main` and pull requests targeting `main`:

1.  Checkout
2.  Node.js 24 setup
3.  `npm ci`
4.  `npm test`
5.  `npm run build`

------------------------------------------------------------------------

## Server Configuration

The server defaults to port `3000`. Override it with the `PORT`
environment variable.

CORS accepts no-origin clients, localhost/loopback, private LAN ranges
(`192.168.x.x`, `10.x.x.x`, and `172.16.x.x`--`172.31.x.x`) and
explicitly configured origins.

Additional origins can be supplied as a comma-separated `CORS_ORIGINS`
environment variable:

``` powershell
$env:CORS_ORIGINS="https://example.com,https://game.example.com"
npm run server
```

------------------------------------------------------------------------

## Security and Network Validation

The multiplayer backend validates important network operations,
including:

-   Vehicle whitelist
-   Map and environment selections
-   Lap count
-   Room capacity
-   Host authorization
-   Ready/race states
-   Map mismatch
-   Multiplayer protocol
-   Packet sequence
-   Position/rotation and numeric bounds
-   Quaternion validity
-   Velocity and vehicle-size bounds
-   Steering and wheel contacts
-   Respawn generation
-   Race finish conditions
-   Socket.IO message buffer size
-   CORS origins

These checks reduce the ability of malformed client data to directly
control multiplayer race state.

------------------------------------------------------------------------

## Assets and Credits

Third-party assets are not owned by VelocityX and remain governed by
their original licenses.

Full details:

``` text
THIRD_PARTY_LICENSES.md
public/assets/vehicles/CREDITS.txt
```

### Chamonix Alps

-   Original title: **asphalt injection - chamonix/alps**
-   Creator: **amogusstrikesback2**
-   Source:
    https://sketchfab.com/3d-models/asphalt-injection-chamonixalps-04740a97e4f44079b3811b291201f4e3
-   License: **Creative Commons Attribution 4.0 International (CC BY
    4.0)**

### Pacific Rush

-   Original title: **tahiti maze**
-   Creator: **amogusstrikesback2**
-   Source:
    https://sketchfab.com/3d-models/tahiti-maze-fb3b6b84b3b7481081f154b973a31616
-   License: **Creative Commons Attribution 4.0 International (CC BY
    4.0)**

### Vehicle Models

-   Creator/source: **Vinish.Dev**
-   Source: https://vinish.dev/free-3d-models/realistic-cars
-   License: **Creative Commons Attribution 4.0 International (CC BY
    4.0)**

### Audio

The VelocityX Audio V3 pack contains processed game audio derived from
source recordings obtained from **Freesound** during development. The
project records those source recordings as **CC0 1.0 Universal**.

Creator names and Freesound sound IDs are retained in
`THIRD_PARTY_LICENSES.md` for provenance.

VelocityX does not claim ownership of the original third-party map,
vehicle or source audio assets.

------------------------------------------------------------------------

## License

VelocityX source code is released under the **ISC License**.

``` text
Copyright (c) 2026 Keerthi Vasan S.
```

See `LICENSE` for the software license.

Third-party assets remain governed by their respective licenses. See
`THIRD_PARTY_LICENSES.md`.

------------------------------------------------------------------------

## Development Status

### Implemented

-   3D browser racing
-   Rapier vehicle physics
-   9 vehicles
-   Chamonix Alps
-   Pacific Rush
-   Free Drive
-   Multiplayer rooms
-   Up to 8 racers per room
-   1--5 lap races
-   Multiplayer synchronization and collisions
-   Live standings and results
-   First-person cockpit camera
-   Third-person chase camera
-   Drift behavior
-   Vehicle recovery
-   Headlights
-   Vehicle audio
-   Motorsport HUD and minimap
-   Graphics/FPS settings
-   Day, Evening, Night and Snow environments
-   Desktop and mobile touch controls
-   Production build
-   GitHub Actions CI
-   Third-party licensing documentation

### Continued Development

Potential future work:

-   Broader automated tests
-   Multiplayer stress testing
-   Performance profiling
-   Bundle/code splitting and loading optimization
-   Continued mobile optimization
-   Additional maps/race content
-   Further camera and driving polish

------------------------------------------------------------------------

## Author

**Keerthi Vasan S.**

GitHub: https://github.com/KeerthiVasan11411

VelocityX: https://github.com/KeerthiVasan11411/VelocityX

------------------------------------------------------------------------

## Acknowledgements

VelocityX is built with open-source web technologies and properly
licensed third-party assets.

Acknowledgements include the Three.js project, Rapier physics,
Socket.IO, the Chamonix/Tahiti map creator, Vinish.Dev, and the
Freesound creators whose CC0 recordings contributed to the processed
VelocityX audio pack.

------------------------------------------------------------------------

```{=html}
<p align="center">
```
`<strong>`{=html}VELOCITYX`</strong>`{=html}`<br>`{=html} Browser
Racing. Real-Time Multiplayer. Built with JavaScript.
```{=html}
</p>
```
