"""Road routing candidates for Ghaziabad and publicly listed Anand Vihar corridor."""
import json
from verify_ek_murti_route import route
routes={
"R4_UP":[[77.334834,28.564628],[77.371785,28.586619],[77.374112,28.624755],[77.4217677,28.6455587],[77.415467,28.670527]],
"R4_DOWN":[[77.415467,28.670527],[77.4217677,28.6455587],[77.374459,28.626565],[77.371988,28.586547],[77.3347,28.564491]],
}
for key,points in routes.items():
    try:
        result=route([{"name":str(i),"coordinates":p} for i,p in enumerate(points)],continue_straight=True)
        print(key+"_RESULT="+json.dumps(result,separators=(",",":")),flush=True)
    except Exception as e:
        print(key+"_ERROR="+str(e),flush=True)
