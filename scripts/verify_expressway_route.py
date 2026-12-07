"""Generate independent Expressway UP/DOWN candidates; no production writes."""
import json
from verify_ek_murti_route import route
# Directional mainline coordinates from archived road geometry. Landmarks
# are projected onto the resulting roads, never used as POI destinations.
up=[("Botanical Garden",[77.33583,28.56414]),("Amity corridor",[77.337068,28.546008]),("Sector 105 corridor",[77.365719,28.527578]),("Advant corridor",[77.409718,28.499307]),("Sector 159 corridor",[77.451768,28.470061]),("Pari Chowk",[77.507563,28.465359])]
down=[("Pari Chowk",[77.507563,28.465359]),("Sector 159 corridor",[77.451662,28.469924]),("Advant corridor",[77.409666,28.499156]),("Sector 105 corridor",[77.365615,28.527442]),("Amity corridor",[77.336961,28.545884]),("Botanical Garden",[77.33583,28.56414])]
for label,anchors in [("UP",up),("DOWN",down)]:
    result=route([{"name":n,"coordinates":p} for n,p in anchors],continue_straight=True)
    print("EXPRESSWAY_"+label+"_RESULT="+json.dumps(result,separators=(",",":")),flush=True)
