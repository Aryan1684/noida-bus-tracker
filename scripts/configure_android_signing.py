"""Configure generated Flutter Gradle project from protected CI secrets, never log keys."""
import os, base64, pathlib, secrets, subprocess
keys=("SIGNING_KEYSTORE_B64","SIGNING_STORE_PASSWORD","SIGNING_KEY_ALIAS","SIGNING_KEY_PASSWORD")
values=[os.environ.get(k,"") for k in keys]
preview = not any(values)
if preview:
    if os.environ.get("SIGNING_REQUIRED") == "true":
        raise SystemExit("Release publication blocked: configure all four persistent Android signing secrets first.")
    # Pin both Flutter invocations to the same disposable certificate.
    # Never use this path for a signed candidate or publication.
    password = secrets.token_hex(24)
    values = ["", password, "androiddebugkey", password]
elif not all(values):
    raise SystemExit("Incomplete Android signing configuration.")
app=pathlib.Path("mobile/android/app")
os.umask(0o077)
store=pathlib.Path(os.environ["RUNNER_TEMP"])/"ci-preview.p12" if preview else app/"ci-release.jks"
if preview:
    subprocess.run([
        "keytool", "-genkeypair", "-noprompt", "-storetype", "PKCS12",
        "-keystore", str(store), "-alias", values[2], "-keyalg", "RSA",
        "-keysize", "2048", "-validity", "30", "-dname", "CN=Android Debug,O=Android,C=US",
        "-storepass:env", "PREVIEW_PASSWORD",
    ], env={**os.environ, "PREVIEW_PASSWORD": password}, check=True)
else:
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
if preview:
    text=text.replace('create("production")', 'create("ciPreview")').replace('signingConfigs.getByName("production")', 'signingConfigs.getByName("ciPreview")')
gradle.write_text(text)
print("Configured one disposable Android Debug key for this run." if preview
      else "Configured persistent release signing.")
