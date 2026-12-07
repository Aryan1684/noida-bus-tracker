"""Road-route Phase 2 corridor independently in both directions."""
import json
from verify_ek_murti_route import route
# Select directional main-road controls, not stop or premises entrances.
up=[("Botanical",[77.33583,28.56414]),("Sector 37 corridor",[77.344241,28.560816]),("Baraula corridor",[77.366456,28.560853]),("Bhangel road",[77.38335,28.545884]),("NSEZ approach",[77.394635,28.533921]),("Phase 2 road",[77.414329,28.535928]),("Kulesara road",[77.426031,28.5358]),("Dadri Road",[77.431623,28.531097]),("Surajpur approach",[77.471302,28.515817]),("LG approach",[77.485732,28.498967]),("Pari",[77.507563,28.465359])]
down=[("Pari",[77.507563,28.465359]),("LG northbound",[77.486072,28.498067]),("Surajpur through road",[77.470227,28.515616]),("Dadri Road",[77.431573,28.530992]),("Kulesara road",[77.426807,28.535479]),("Phase 2 westbound",[77.421734,28.536083]),("NSEZ vicinity",[77.399032,28.534705]),("Bhangel road",[77.38335,28.545884]),("Baraula corridor",[77.359324,28.561158]),("Sector 37 corridor",[77.341757,28.560258]),("Botanical",[77.33583,28.56414])]
for label,anchors in [("UP",up),("DOWN",down)]:
    result=route([{"name":n,"coordinates":p} for n,p in anchors],continue_straight=True)
    print("PHASE2_"+label+"_RESULT="+json.dumps(result,separators=(",",":")),flush=True)
