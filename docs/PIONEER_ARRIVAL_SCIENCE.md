# Pioneer arrival science

The 1986 initiative is alternate history. No calendar launch date or historical Saturn V Mars flight is implied. [ArrivalOrbit](../src/models/starship/ArrivalOrbit.ts) owns the coplanar circular-planet approximation. [ArrivalMission](../src/models/starship/ArrivalMission.ts) budgets propellant in SI. [ArrivalTimeline](../src/models/starship/ArrivalTimeline.ts) maps mission time to playback. Neither the compressed gameplay radius nor its 90 s specific impulse enters this study.

## Vehicle and ascent

[NASA TM X-53639](https://ntrs.nasa.gov/api/citations/19670029370/downloads/19670029370.pdf#page=38), section II, figure A-4 and tables 1 and 4, studied an uncrewed SA-516 derivative using standard J-2 engines. Separate mainstage propellant capacities from engine transients, ullage, coast losses and hardware at separation. Separation masses include the interstage pieces that leave with each booster. The large lower ring drops separately. The instrument unit stays on S-IVB.

| Stage | Mainstage capacity | Separated hardware and residuals | Thrust per engine | Specific impulse |
| --- | ---: | ---: | ---: | ---: |
| S-IC, five F-1 | 2,085.7 t | 148.1 t | 6.77 MN at sea level | 264.5 s at sea level |
| S-II, five J-2 | 440.0 t | 45.7 t | 1.018 then 0.841 MN | 422.1 then 426.47 s |
| S-IVB, one J-2 | 104.3 t | 11.84 t plus 1.84 t instrument unit | 0.912 MN | 427 s |

The fictional forward stack adds a 4 t complete fairing in place of the study's nose cone, 1 t adapter, 2 t cruise bus and 10 t Pioneer. Total liftoff mass is about 2,868 t, thrust to weight 1.20. [LaunchDimensions](../src/models/starship/LaunchDimensions.ts) specifies the 6.6 m outer shell, 2.1 m bus bay and 108° wing fold. The deployed span exceeds 9 m. Check all folded geometry against the local tapered inner radius. Keep wings, hatch and landing supports stowed through ascent.

- The estimated engine clocks use mass flow = thrust / (standard gravity × specific impulse). The study's four-second F-1 centre cutoff lead puts final cutoff at T+160.6 s. Start ullage, separate the booster with retrorockets, then start S-II at T+164.4 s. Release the lower interstage ring at T+190.6 s.
- Use the [Apollo 11 sequence](https://www.nasa.gov/wp-content/uploads/static/history/afj/pdf/saturn-V-step-by-step.pdf#page=61) as timing anchors for S-II centre cutoff and mixture shift at T+460.6 and 498 s. Final cutoff occurs near T+546.3 s. Settle propellants, drop S-II with its upper taper and clear the J-2 before firing S-IVB. Assume 850 m/s remaining for insertion. Its first burn lasts about 115.5 s to T+665.8 s. These are estimates without full ascent guidance or aerodynamic loads.

## Injection and cruise

The [TRW Voyager Mars study](https://ntrs.nasa.gov/api/citations/19680009684/downloads/19680009684.pdf#page=10), appendices A and B §9, proposed opening the forward shroud in stable Earth parking orbit and using the S-IVB restart for Mars injection. Wait for cutoff, negligible aerodynamic heating and pressure, attitude hold and a clear separation path. Throw the shells clear before restart.

Three 185 km circuits take about 4.40 h, within the [SA-503 manual](https://ntrs.nasa.gov/api/citations/19750063889/downloads/19750063889.pdf#page=126) J-2 restart interval of roughly 90 min to 6 h. Charge 1.65 t for the study's 4.5 h venting and auxiliary systems. Vent during coast, condition feed lines, repressurize tanks, settle propellants using auxiliary thrusters and then restart. A real derivative would need slosh baffles reviewed for this burn split.

At Earth excess speed 2.945 km/s the required squared excess speed C₃ is 8.67 km²/s². The [JPL gravitational parameters](https://ssd.jpl.nasa.gov/astro_par.html) give an impulsive departure of 3.616 km/s. Integrating thrust along velocity until speed² − 2μ/r reaches C₃ gives about 3.626 km/s over 282 s, consuming 61.4 t of the 105.9 t restart stack. About 17.8 t of mainstage propellant remains, above an assumed 5 t minimum. No additional kick stage is required. Separate only after cutoff and stabilization. Leave the adapter with the upper stage, vent away from the payload and bias its flight to miss Mars.

Over the ideal 258.87-day transfer, the assumed bus supplies power, cooling and guidance. Its 550 kg storable propellant allocation at 300 s specific impulse covers 100 m/s corrections for the 12 t stack and 30 m/s clearance after release. Detach before orbit insertion onto a non-impacting flyby. The 300 km approach periapsis clears the atmosphere even without capture. No debris trajectory is certified. Active cooling limiting methane and oxygen loss to 1% is fictional. [NASA's cryogenic storage work](https://www.nasa.gov/centers-and-facilities/glenn/brr-its-cold-in-here-nasas-cryo-efforts-beyond-the-atmosphere/) illustrates why this requires dedicated hardware.

## Capture and landing

Pioneer includes Terra A in its assumed 2,500 kg dry mass, plus 7,500 kg combined propellant, 180 kN maximum thrust and 340 s specific impulse. Each burn multiplies mass by exp(−Δv / (9.80665 × 340)). The 75 kg cruise loss leaves 9,925 kg at approach.

| Manoeuvre | Charged Δv | Physical duration | Approximate resulting mass |
| --- | ---: | ---: | ---: |
| Periapsis retroburn into 300 × 10,000 km orbit | 1,232 m/s | 57 s | 6,859 kg |
| Apoapsis deorbit at 20% throttle | 52 m/s | 10 s | 6,752 kg |
| Lift-up entry to 6 km above datum | aerodynamic | 412 s | 6,752 kg |
| Powered descent including 20% Δv contingency | 1,225 m/s | 61 s nominal | 4,676 kg |

Circular capture at 300 km alone would cost 2,091 m/s. The ellipse saves about 859 m/s and reaches apoapsis roughly 11,979 s after capture. Lower the virtual periapsis to −100 km and intercept the atmosphere 11,121 s later at 120 km, 4.39 km/s and −12.5°. The midpoint integration uses a spherical nonrotating planet, exponential density (0.02 kg/m³ at datum, 11.1 km scale height), fixed 12 m² reference area, drag coefficient 0.8 and lift coefficient 0.25. Lift points up throughout, allowing a brief climb during braking.

At 6 km the estimate is 856 m/s. Assume powered horizontal braking over 40 s and constant vertical deceleration to 1.5 m/s, with gravity charged throughout and no further drag credit. Peak required thrust is about 148 kN. This [supersonic retropropulsion concept](https://ntrs.nasa.gov/citations/20190028442) requires throttle control and a timely attitude change. Wind, terrain, heating, attitude dynamics and control margins remain unvalidated.

The resulting **roughly 29%** remaining tank fraction follows from the charged burns, including contingency. Gameplay rounds the starting reserve to **30%** for new ships on the compressed profile. The mission calculation never updates saves or existing fuel.
