"""Configure generated Flutter Gradle project from protected CI secrets, never log keys."""
import os, base64, pathlib, re
keys=("SIGNING_KEYSTORE_B64","SIGNING_STORE_PASSWORD","SIGNING_KEY_ALIAS","SIGNING_KEY_PASSWORD")
values=[os.environ.get(k,"") for k in keys]
if not any(values):
    if os.environ.get("SIGNING_REQUIRED") == "true":
        raise SystemExit("Release publication blocked: configure all four persistent Android signing secrets first.")
    print("No persistent signing key configured; candidate build only.")
    raise SystemExit(0)
if not all(values):
    raise SystemExit("Incomplete Android signing configuration.")
app=pathlib.Path("mobile/android/app")
store=app/"ci-release.jks"
store.write_bytes(base64.b64decode(values[0],validate=True))
store.chmod(0o600)
props=app.parent/"key.properties"
def escape(value):
    if "\n" in value or "\r" in value: raise ValueError("Invalid signing property")
    return value.replace("\\","\\\\").replace(" ","\\ ").replace("=","\\=").replace(":","\\:")
props.write_text("storeFile="+escape(str(store.resolve()))+"\nstorePassword="+escape(values[1])+"\nkeyAlias="+escape(values[2])+"\nkeyPassword="+escape(values[3])+"\n")
props.chmod(0o600)
gradle=app/"build.gradle.kts"
if not gradle.exists(): raise SystemExit("Expected generated Kotlin Gradle project")
text=gradle.read_text()
if 'signingConfig = signingConfigs.getByName("debug")' not in text: raise SystemExit("Unexpected generated signing layout")
text="import java.util.Properties\n"+text
text=text.replace("android {",'''val releaseProperties = Properties().apply { rootProject.file("key.properties").inputStream().use { load(it) } }
android {
    signingConfigs {
        create("production") {
            storeFile = file(releaseProperties.getProperty("storeFile"))
            storePassword = releaseProperties.getProperty("storePassword")
            keyAlias = releaseProperties.getProperty("keyAlias")
            keyPassword = releaseProperties.getProperty("keyPassword")
        }
    }''',1)
text=text.replace('signingConfig = signingConfigs.getByName("debug")','signingConfig = signingConfigs.getByName("production")',1)
gradle.write_text(text)
print("Configured persistent release signing.")
