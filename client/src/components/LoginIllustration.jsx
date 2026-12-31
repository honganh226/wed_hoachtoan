export function TransportBrand() {
  return (
    <div className="ha-brand">
      <svg className="ha-logo" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="10" fill="#1261b4"/><path fill="none" stroke="white" strokeWidth="2.3" strokeLinejoin="round" d="M7 13L20 6l13 7v14l-13 7-13-7zM7 13l13 7 13-7M20 20v14M13 10l13 7v13"/><path fill="#58e3cd" d="M9 17l8 4.5v9L9 26z"/></svg>
      Quản lý vận tải
    </div>
  );
}

export default function LoginIllustration() {
  return (
    <div className="ha-port">
      <svg viewBox="0 0 620 800" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stopColor="#afd4f2"/><stop offset=".56" stopColor="#ebf6fc"/><stop offset=".78" stopColor="#ffdeb4"/></linearGradient>
      <linearGradient id="water" x2=".2" y2="1"><stop stopColor="#88c4d8"/><stop offset="1" stopColor="#1c5d8c"/></linearGradient>
      <pattern id="rib" width="6" height="30" patternUnits="userSpaceOnUse"><path d="M2 0V30" stroke="#072e54" opacity=".23" strokeWidth="2"/></pattern>
      <g id="box"><rect width="72" height="30" rx="1"/><rect width="72" height="30" fill="url(#rib)"/><path d="M0 1H72" stroke="white" opacity=".45"/></g>
      <g id="crane" fill="currentColor" stroke="currentColor">
      <path d="M0 0L30 -140H70L100 0M46 -132V-245H53V-125M0 -65H94" fill="none" strokeWidth="9"/>
      <path d="M-118 -161H137V-151H-118Z M99 -151h34v23h-34Z M-55 -151h19v13h-19Z"/>
      <path d="M-118 -161L45 -242L130 -161M-38 -161L45 -242L90 -161M-53 -140v56h14v-56" fill="none" strokeWidth="2.5"/>
      </g>
      </defs>
      <path fill="url(#sky)" d="M0 0H620V800H0Z"/>
      <circle cx="214" cy="349" r="85" fill="#fff4d5"/>
      <path d="M0 278h130l-12 -5H52l-20 -7H0M284 254h178l-54 -6h-51l-22 -5Z M80 374h185l-40 -6H100Z" fill="white" opacity=".62"/>
      <path d="M128 215q11 -4 20 7q4 -11 17 -13M191 188q7 -2 13 5q4 -8 12 -8M250 243q7 -3 12 4q4 -7 10 -7" fill="none" stroke="#386288" strokeWidth="3" strokeLinecap="round"/>
      <path d="M0 456L70 411L111 428L167 396L201 392L300 449L399 401L620 443V530H0Z" fill="#bad3df"/>
      <g color="#7ca5bd"><use href="#crane" transform="translate(18 502) scale(.62)"/><use href="#crane" transform="translate(342 502) scale(.78)"/></g>
      <use href="#crane" color="#416d90" transform="translate(478 510) scale(1.24)"/>
      <path fill="#628fac" d="M0 486H620V535H0Z"/><path fill="url(#water)" d="M0 517H620V800H0Z"/>
      <g transform="translate(66 514)">
      <path d="M29 0v-97h76V0M19 -99h94v15H19" fill="#f6fbff"/>
      <path d="M49 -98v-48m-12 17h27m19 31v-26" stroke="#274667" strokeWidth="3"/>
      <path d="M24 -95h84M41 -69h48M41 -52h48" stroke="#204670" strokeWidth="7" strokeDasharray="11 4"/>
      <g fill="#1c6896"><use href="#box" x="115" y="-31"/><use href="#box" x="189" y="-31" fill="#e98248"/><use href="#box" x="263" y="-31"/><use href="#box" x="337" y="-31" fill="#259b9c"/>
      <use href="#box" x="115" y="-63" fill="#249999"/><use href="#box" x="189" y="-63"/><use href="#box" x="263" y="-63" fill="#e26539"/><use href="#box" x="337" y="-63" fill="#ffb452"/>
      <use href="#box" x="189" y="-95" fill="#ef984c"/><use href="#box" x="263" y="-95" fill="#29999c"/></g>
      <path d="M445 -17v-49m-10 18h20" stroke="#23476a" strokeWidth="3"/>
      <path d="M0 -7H365L403 -24H503L452 49H33Z" fill="#0c3359"/><path d="M0 -7H365L403 -24H503L494 -12L430 4H5Z" fill="#214e78"/>
      <path d="M24 34H463L451 51H33Z" fill="#de643e"/><circle cx="454" cy="3" r="5" fill="#85a7b8"/>
      </g>
      <path d="M0 564h561l-58 10H123Z M121 583h362l-130 14H171Z M283 604h128l-89 12H210Z" fill="#164d76" opacity=".6"/>
      <path d="M0 544h68m423 22h129M29 601h145m256 4h105m-387 30h137m-42 19h145M0 690h228m136 22h238M31 750h330" stroke="#d3f6fb" strokeWidth="4" opacity=".56"/>
      </svg>
    </div>
  );
}
