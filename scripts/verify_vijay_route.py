"""Independent Vijay Nagar highway corridor routes; use highway references, not residential POI."""
import json,urllib.request
from verify_ek_murti_route import route
# Resolve the highway near Vijay Nagar by inspecting the Sector 62 to Gaur Chowk
# through path first. Do not route into the supplied residential POI.
for label,anchors in [
("UP",[("Botanical",[77.334834,28.564628]),("Sector 52",[77.371785,28.586619]),("Sector 62 through road",[77.374112,28.624755]),("Vijay Nagar highway",[77.422634,28.639952]),("Gaur Chowk",[77.435,28.615]),("Chaar Murti",[77.427793,28.604045]),("D-Mart",[77.436545,28.590644]),("Bisrakh",[77.441297,28.583312]),("Ace City",[77.45439,28.560962]),("Sarin",[77.472298,28.526572]),("Surajpur",[77.470445,28.515624]),("LG",[77.494688,28.486569]),("Pari",[77.507563,28.465359])]),
("DOWN",[("Pari",[77.507563,28.465359]),("LG",[77.494693,28.485838]),("Surajpur",[77.470227,28.515616]),("Sarin",[77.472298,28.526572]),("Ace City",[77.454206,28.560483]),("Bisrakh",[77.440123,28.584867]),("D-Mart",[77.435247,28.591801]),("Chaar Murti",[77.426553,28.604013]),("Gaur Chowk",[77.435,28.615]),("Vijay Nagar highway",[77.422634,28.639952]),("Sector 62 through road",[77.374459,28.626565]),("Sector 52",[77.371988,28.586547]),("Botanical",[77.3347,28.564491])])]:
    result=route([{"name":n,"coordinates":p} for n,p in anchors],continue_straight=True)
    print("VIJAY_"+label+"_RESULT="+json.dumps(result,separators=(",",":")),flush=True)
