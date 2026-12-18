const choices = document.querySelector("#choices");
const ask = document.querySelector("#ask");
const email = ask.href;
choices.hidden = false;
choices.addEventListener("change", () => {
    const amount = choices.querySelector("input:checked")?.value;
    if (!["20", "50", "100", "200"].includes(amount)) return;
    ask.href = email + "&body=" + encodeURIComponent(
        "Hi Aryan, I’d like to support Noida Bus Tracker with a one-time contribution of ₹" + amount + ". Please let me know when payments open."
    );
    ask.textContent = "Ask about contributing ₹" + amount;
});
