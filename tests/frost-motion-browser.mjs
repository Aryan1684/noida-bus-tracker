import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
    for (const width of [390, 1280]) {
        const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: "no-preference" });
        // Exercise the real theme and styles without live GPS, analytics or the seasonal schedule.
        const origin = "https://deploy-preview-1--noidabus.netlify.app";
        await page.route("**/*", route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin || !/^\/(index\.html|sleep\.html|christmas\.js|[\w-]+\.css)$/.test(url.pathname)) {
                return route.abort();
            }
            return route.fulfill({ path: fileURLToPath(new URL("../frontend" + url.pathname, import.meta.url)) });
        });

        for (const [path, selectors] of [
            ["index.html", [".weather-bus", ".weather-scene .aqua-train"]],
            ["sleep.html", [".night-train"]]
        ]) {
            await page.goto(origin + "/" + path + "?christmas=preview");
            const frost = page.getByRole("button", { name: "Toggle Frost Mode" });
            const snow = page.locator(".christmas-snow");
            const states = () => page.evaluate(list => list.map(selector =>
                document.querySelector(selector).getAnimations()[0]?.playState ?? "none"), selectors);
            const running = selectors.map(() => "running");
            assert.equal(await snow.isVisible(), true);
            assert.deepEqual(await states(), running);
            const before = await page.evaluateHandle(list => list.map(selector => {
                const animation = document.querySelector(selector).getAnimations()[0];
                return { selector, animation, time: animation.currentTime };
            }), selectors);
            await frost.click();
            assert.equal(await snow.isVisible(), false);
            assert.deepEqual(await states(), running, path + " with Frost off at " + width);
            await page.waitForFunction(vehicles => vehicles.every(({ selector, animation, time }) =>
                document.querySelector(selector).getAnimations()[0] === animation && animation.currentTime > time
            ), before, { timeout: 3000 });
            await before.dispose();
            await page.reload();
            assert.equal(await frost.getAttribute("aria-pressed"), "false");
            assert.deepEqual(await states(), running);
            await frost.click();
            assert.equal(await snow.isVisible(), true);
            assert.deepEqual(await states(), running);
            await page.emulateMedia({ reducedMotion: "reduce" });
            assert.deepEqual(await states(), selectors.map(() => "none"));
            await page.emulateMedia({ reducedMotion: "no-preference" });
        }

        await page.goto(origin + "/index.html?newyear=preview");
        await page.getByRole("button", { name: "Toggle decorative seasonal animation" }).click();
        assert.deepEqual(await page.locator(".weather-bus,.weather-scene .aqua-train")
            .evaluateAll(vehicles => vehicles.map(el => el.getAnimations()[0].playState)), ["paused", "paused"]);
        await page.close();
    }
} finally {
    await browser.close();
}
