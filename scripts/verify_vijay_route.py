"""Independent Vijay Nagar highway corridor routes; use highway references, not residential POI."""
import json,urllib.request
from verify_ek_murti_route import route
# Resolve the highway near Vijay Nagar by inspecting the Sector 62 to Gaur Chowk
# through path first. Do not route into the supplied residential POI.
for label,anchors in [
("UP",[("Botanical",[77.334834,28.564628]),("Sector 52",[77.371785,28.586619]),("Sector 62 through road",[77.374112,28.624755]),("Vijay Nagar eastbound highway",[77.421231,28.640651]),("Taj Highway junction",[77.411126,28.638935]),("Gaur City 2 corridor",[77.415565,28.622923]),("Gaur Chowk through road",[77.420951,28.613201]),("Chaar Murti southbound road",[77.428207,28.603215]),("D-Mart",[77.436545,28.590644]),("Bisrakh",[77.441297,28.583312]),("Ace City",[77.45439,28.560962]),("Sarin",[77.472298,28.526572]),("Surajpur",[77.470445,28.515624]),("LG",[77.494688,28.486569]),("Pari",[77.507563,28.465359])]),
("DOWN",[("Pari",[77.507563,28.465359]),("LG",[77.494693,28.485838]),("Surajpur",[77.470227,28.515616]),("Sarin",[77.472298,28.526572]),("Ace City",[77.454206,28.560483]),("Bisrakh",[77.440123,28.584867]),("D-Mart",[77.435247,28.591801]),("Chaar Murti approach",[77.428847,28.601534]),("Gaur Chowk northbound",[77.420805,28.613104]),("Gaur City 2 northbound",[77.415511,28.622652]),("Taj Highway northbound",[77.411578,28.637759]),("Vijay Nagar westbound highway",[77.422634,28.639952]),("Sector 62 through road",[77.374459,28.626565]),("Sector 52",[77.371988,28.586547]),("Botanical",[77.3347,28.564491])])]:
    result=route([{"name":n,"coordinates":p} for n,p in anchors],continue_straight=True)
    print("VIJAY_"+label+"_RESULT="+json.dumps(result,separators=(",",":")),flush=True)
