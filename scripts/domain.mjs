import { assessZone, readZone, RENDER_APEX_IP } from "../src/domain.mjs";

const domain = process.argv[2] || process.env.OCEAN_DOMAIN || "oceangm.shop";

function line(label, value) {
  console.log(label.padEnd(13) + value);
}

function verdict(zone, report) {
  if (report.state === "parked") {
    return "parked. Create the Render service first, then point A @ at " + RENDER_APEX_IP + ".";
  }
  if (report.state === "render") {
    return "on Render. Add the domain in Render -> Settings -> Custom Domains, then press Verify.";
  }
  if (report.state === "serving") {
    return "serving. Confirm the page is Ocean, not another host.";
  }
  if (report.state === "unresolved") {
    return "no A record. Add the Render A record or restore the parked records.";
  }
  return "unclassified. Read the records above.";
}

try {
  const zone = await readZone(domain);
  const report = assessZone(zone);

  console.log("");
  console.log("Ocean domain check  " + zone.domain);
  console.log("");
  line("Nameservers", zone.nameservers.join(", ") || "none");
  line("Provider", report.provider);
  line("A", (zone.a.join(", ") || "none") + (report.parked ? "  (GoDaddy parking)" : ""));
  line("AAAA", zone.aaaa.join(", ") || "none");
  line("www", zone.www.cname.length ? "CNAME " + zone.www.cname.join(", ") : "no CNAME");
  line("www A", zone.www.a.join(", ") || "none");
  line("MX", zone.mx.map((record) => record.exchange + " (" + record.priority + ")").join(", ") || "none");
  line("SPF", report.hasSpf ? "present" : "missing");
  line("TXT", zone.txt.filter((record) => !/^v=spf1\b/i.test(record)).map((record) => record.slice(0, 90)).join(" | ") || "none");
  line("DMARC", zone.dmarc.join(" | ") || "none");
  line(
    "HTTPS",
    zone.http.error
      ? "failed: " + zone.http.error
      : String(zone.http.status) +
          (zone.http.location ? " -> " + zone.http.location : "") +
          (zone.http.title ? '  "' + zone.http.title + '"' : ""),
  );
  console.log("");
  console.log("Verdict: " + verdict(zone, report));
  if (report.issues.length) {
    console.log("");
    console.log("Notes:");
    for (const issue of report.issues) console.log("- " + issue);
  }
  console.log("");
  console.log("Render target: A @ -> " + RENDER_APEX_IP + ", CNAME www -> <service>.onrender.com");
  console.log("");
} catch (error) {
  console.error("Domain check failed: " + (error && error.message ? error.message : error));
  process.exitCode = 1;
}
