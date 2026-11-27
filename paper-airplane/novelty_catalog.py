"""Designs checked for the novelty review, by source. Writes tutorial/novelty.json."""
import json
SRC = {
 "Fold 'N Fly (foldnfly.com, full hangar)": ["The Bird","Sky OmniWing","Basic Dart","Heavy-Nosed Plane","Fast Hawk","Lock-Bottom","Horizon","Hunting Flight","Tail Spin","Lift Off","V-Wing","Sonic Jet","The Arrow","Raven","The UFO","Spinner Plane","Soaring Eagle","Navy Plane","Stealth Glider","Fast Glider","Trooper","Space Fighter","Arrowhead","Condor","Canard","Mosquito","Flying Shovel","The Stable","Spin Plane","Origami Plane","Zip Dart","Fast Swallow","Vulture","Loop Plane","Wilson","Tailed Plane","Stunt Plane","Underside Plane","Sailor Wing","Uppercat","The Buzz","Gliding Plane","Eagle Eye","King Bee","Boomerang","The Square","White Dove","Light Spinner","Fun Flyer","Wedge Plane","Jet Fighter","The Basic","Sea Glider","Cross Wing","Royal Wing","Star Wing","The Sprinter","Water Plane"],
 "paperairplanes.co.uk": ["Classic Dart","The Swallow","Paper Rocket","Napkin Paper Airplane","Origami Paper Airplane","Rapier","Floating Paper Airplane","Flying Fish","Dmitri's Paper Airplane","Dragon","Edmonton Shadow","Trapezium","Nose Heavy Paper Airplane","Origami Paper Airplane II","Origami Paper Airplane III","Cobra","Lightning","Nick's Paper Airplane","Sabretooth","Paper Frisbee","Paper Blimp","Paper Helicopter"],
 "AeroCorner, 25 designs that fly": ["Long Needle Dart","Suzanne (John Collins)","Nakamura Lock","Wide-Wing Floater","Delta-Wing Jet","Straw and Card Canard Glider","Hoop Glider","The Flying Wing (clip-nose delta)","Looping Stunt Plane","Rolling Plane","Circling Glider","Paper-Clip Nose Dart","Cardstock Breeze Cutter","Winglet Glider","V-Wing Self-Righter","Index-Card Mini Dart","Square-Sheet Origami Dart","Tail-Fin Tracker","Cut-Elevon Stunt Jet","Rubber-Band Launched Glider","Swept-Wing Fighter","Straw Biplane","Slim Concorde-Style Delta"],
 "Record and historic designs (Wikipedia, Smithsonian, Popular Science)": ["Ninomiya N-424 (White Wings)","Ninomiya F-4 Phantom glider","Paper Pilot U-2","Paper Pilot Trislander","Papercopter","Neu autogyro","Zongker autogyro","Paperang (Edmond Hui)","Art Deco Wing (Michael LaFosse)","Tumblewing (walkalong glider)","Ken Blackburn BPS1 flying wing","Hooven paper flying wing (1967)","Takuo Toda Sky King","Shin Moo Joon / Chee Yie Jian distance plane","John Collins Tube","JPL Ring-Wing Glider","NASA PA-1","NASA PA-2"],
 "Instructables Omniwing family": ["Omniwing","Simple Omniwing","Turbo Omniwing","Super Omniwing","Omniwing Zeta","Omniwing Swift","SkyOmniwing","Simple SkyOmniwing","OmniScimitar","Simple OmniScimitar","Turbo OmniScimitar","SkyOmniScimitar","Scimitar","OmniCruiser","OmniDelta","Turbo OmniDelta","Aerowing","Swift"],
 "Art of Manliness, Frugal Fun, KiwiCo, school guides": ["Bulldog Dart","Harrier","Hammer","The Rocket","The Falcon","The Super Glider","The Glider (wide wing)","The Stunt Flyer","KiwiCo Stunt Plane"],
}
seen, out = set(), {}
for s, names in SRC.items():
    u = [n for n in names if n.lower() not in seen]
    seen.update(n.lower() for n in names)
    out[s] = u
total = sum(len(v) for v in out.values())
json.dump(dict(total=total, sources=out), open("tutorial/novelty.json", "w"), indent=1)
print(total, {k: len(v) for k, v in out.items()})
