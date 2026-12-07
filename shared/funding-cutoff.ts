const zone = "America/Denver";
const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
function parts(date: Date) {
  return Object.fromEntries(clock.formatToParts(date).filter(p => p.type !== "literal").map(p => [p.type, Number(p.value)]));
}
/** Resolve a Denver wall-clock cutoff to an instant, including DST transition days. */
export function fundingCutoffState(now = new Date()) {
  const local = parts(now);
  return [{label:"ACH",hour:14,minute:15},{label:"Wire",hour:13,minute:15}].map(cutoff => {
    const nominal = Date.UTC(local.year,local.month-1,local.day,cutoff.hour,cutoff.minute);
    let target = nominal;
    for(let i=0;i<3;i++) {
      const p = parts(new Date(target));
      const offset = Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second)-target;
      target = nominal-offset;
    }
    const remaining = (target-now.getTime())/60000;
    const difference = remaining < 0 ? Math.floor(remaining) : Math.ceil(remaining);
    return {
      label:cutoff.label,
      time:new Intl.DateTimeFormat("en-US",{timeZone:zone,hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(new Date(target)),
      minutes:cutoff.hour*60+cutoff.minute, difference,
      imminent:difference>=0&&difference<=30, passed:remaining<0,
    };
  });
}
