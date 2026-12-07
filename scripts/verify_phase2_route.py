"""Road-route Phase 2 corridor independently in both directions."""
import json
from verify_ek_murti_route import route
# Controls on known Dadri Road corridor; exact carriageways are provisional.
up=[("Botanical",[77.33583,28.56414]),("Sector 37",[77.340573,28.560815]),("Baraula",[77.370244,28.55984]),("Phase 2",[77.422481,28.536178]),("Kulesara corridor",[77.430172,28.531711]),("Surajpur",[77.471302,28.515817]),("LG",[77.494173,28.486201]),("Pari",[77.507563,28.465359])]
down=[("Pari",[77.507563,28.465359]),("LG northbound",[77.494693,28.485838]),("Surajpur through road",[77.470227,28.515616]),("Kulesara corridor",[77.430172,28.531711]),("Phase 2",[77.422481,28.536178]),("Baraula",[77.370244,28.55984]),("Sector 37",[77.340573,28.560815]),("Botanical",[77.33583,28.56414])]
for label,anchors in [("UP",up),("DOWN",down)]:
    result=route([{"name":n,"coordinates":p} for n,p in anchors],continue_straight=True)
    print("PHASE2_"+label+"_RESULT="+json.dumps(result,separators=(",",":")),flush=True)
