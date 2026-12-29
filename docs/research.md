# The research behind QueryGuard

What other people have found out about location, privacy and faked positions, and what each finding
changed here. How QueryGuard works is in [the protocol](protocol.md), and how it holds up against an
attacker is in [the attack lab](attack-lab.md).

The numbers in brackets are in [the list of sources](#sources), put together in December 2026. The list
also says how far each one was read, because some were opened only in part and a few only turned up in a
search. Open a source yourself before you cite it in the report.

## In short

| What others found | What was done about it here |
|---|---|
| Yes-or-no answers are enough to find somebody, even if no distance is ever shown | Only registered zones can be asked about, and there is a limit on how closely all the answers together may place a phone |
| Noise that is fresh each time averages out | A phone that stays somewhere answers from one remembered spot |
| A hidden circle round a home gives the home away | Nothing that others can see starts or stops at a private place |
| Limits for each asker fail if the askers share | There is a second limit, for everybody together |
| A short random delay hides little | A headcount's mark goes out once, at any moment while the headcount is open |
| Numbers of people can point at one of them | Small numbers aren't shown, and neither is "everybody" |
| Faked satellite signals don't reach the motion sensor | A position that moves while the phone lies still counts as faked |
| No ordinary protocol can prove where somebody is if cheaters work together | The evidence gets a rating, and a site can show codes of its own |
| A log can show different people different things | The server signs how far its log has come, so that people can compare |

## 1. Asking is enough

- **Dating apps** [1]. Of 15 apps with at least ten million downloads each, six let others work out
  exactly, or nearly exactly, where a user is. Four of them gave it away through a filter. "Show people
  within this distance" is a yes or no, and whoever moves until the answer changes knows the distance.
  Two of the four don't even show distances.
- **What held up** [1]. Two apps first move everybody to a fixed point of a large square, a mile or a
  kilometre wide, and work out distances only then.
- **How to measure it** [2]. By how far off the attacker still is, given what they knew before. Two
  popular measures, k-anonymity and entropy, didn't go along with that.

**Here.** "Was this phone inside this circle?" is the same kind of yes or no, so a proof that hides the
position isn't enough on its own. The lab finds a phone with 15 to 19 such questions. So a verifier can
ask only about zones the admin registered, and [the overlap limit](protocol.md#the-overlap-limit) keeps
track of what the answers add up to. Large squares would be simpler, but they can't confirm a visit to
one building: in the lab, squares of 500 m and more [confirm none](attack-lab.md#the-trade-off). The lab
measures how far off the attacker is, too, but its attacker knows nothing about the person beforehand.

## 2. Fresh noise averages out

- **In theory** [3]. If every report gets noise of its own, somebody who never moves is given away as the
  reports pile up, because they all centre on the real place. Sending the last report again while it is
  still good enough brought the average error down by up to 40%, or the privacy spent by up to 64%.
- **In Android** [4], which blurs the position for apps that may only know it roughly. The comments in its
  code say why the blur is neither fresh each time (it could be averaged out) nor fixed (it could be
  worked out). It drifts: about 3% of it is replaced every hour.

**Here.** GPS error is noise of that kind, and it took the lab to show it. After two weeks of nightly
questions, 23 of 60 homes were placed more closely than the limit allows. Now a phone that stays
somewhere keeps to [one remembered spot](protocol.md#4-what-the-phone-records-and-seals), and
[none are](attack-lab.md#h3-night-after-night). That spot could be worked out as well, but only as far as
the overlap limit lets it, because that limit counts for good.

## 3. A private zone gives itself away

- **Strava, 2018** [5]. One user in six hid the part of a route near a chosen place. From one month of
  public posts, the authors found that place for 84% of the people with more than one such route. With the
  circle moved aside, a simple attack still found 36 to 45%.
- **Four years later** [6]. With the circles moved aside, up to 85% could be found, and 55% with a circle
  of 1 km. The posts still gave away how far people went inside the circle, and there are only so many
  streets. Drawing a new circle could even help the attacker.

**Here.** Those circles leaked because a route visibly stopped at their edge. A
[private place](protocol.md#14-what-the-phones-owner-can-do) has no edge that shows: the phone goes on
recording and sealing, and a question about that time gets the same "no proof" as an absence. The circle
is moved 40 to 150 m aside all the same, in case it ever gets out.

## 4. One limit for each asker, and one for all

- **Budgets for advertising on the web** [7]. A limit for each asker means little if askers share what they
  learn. One limit for all of them closes that gap, but then one greedy asker can use it up for the rest.
  The authors keep both: a tight one for each, and a looser one for all, with quotas inside it.

**Here** it is the same, without the quotas. A refusal by
[the limit for everybody](protocol.md#the-limit-for-everybody-together) would tell a verifier something
about other people's questions, so it reads as an ordinary "no proof". Without quotas, one organisation's
answers can use up what another needs. The lab shows
[when that happens](attack-lab.md#several-organisations-at-one-site), and that one zone for each site
avoids it.

## 5. Time tells too

- **Delivery receipts** [8]. How long a message takes to be confirmed tells three places in one city apart,
  with more than 80% accuracy.
- **Random delays** [9]. Waiting up to five seconds at random before answering didn't help against somebody
  who may ask as often as they like. The attack was still right more than 90% of the time, because the
  quickest of many answers shows the real time. The authors tried two places, and network pings only.

**Here.** [A headcount](protocol.md#11-headcounts) is meant to be anonymous, so a phone sends its mark
once, at a random moment of the whole time it is open. Every phone fetches the list, whether or not it was
there. And if several batches would do for a proof, the phone picks by a secret draw, because the
earliest would tell when it arrived.

## 6. Numbers of people can point at one

- **Counts by place and hour** [10]. From nothing but such counts, somebody who knows a little about a
  person's movements can tell whether that person is among those counted. In groups of 100 the attack
  scored up to 0.83, where 0.5 is guessing and 1 is perfect. With older counts of the same group to learn
  from, it scored up to 1, even with 9,500 people. Larger groups make it harder. Added noise helps, but
  spoils the counts.

**Here.** A headcount covers one registered zone and one stretch of time that is over. Nothing below 5 is
shown, the number stays 2 short of everybody who could count, and an organisation gets only so many a day.
That makes such comparisons harder, not impossible. No noise is added, so there is no mathematical
guarantee.

## 7. Faked positions

- **A survey of faked satellite signals** [11]. Motion sensors don't use satellites, so a fake doesn't
  reach them, and a mismatch gives it away. The hard part is not to accuse honest phones, because phones
  differ. One app in the survey compares GPS with the mobile network's position (200 m apart is
  suspicious) and with its time, and looks at the signals' strength and at Android's flag for mock
  locations.

**Here.** A position that has moved more than 100 m while the phone lay still
[counts as faked](protocol.md#9-how-far-the-evidence-is-trusted). First three times both fixes' accuracy
is taken off, because with less than that our own tests accused honest phones. A web page can see neither
the network's position nor the signals nor the flag. The Android app could.

## 8. Proving that you were there

- **Messages alone can't do it** [12]. Cheaters who work together can fake any ordinary protocol of that
  kind, whatever is assumed about their computers. The ways out are trusted hardware and quantum
  communication.
- **Witnesses** [13]. Phones near each other vouch for one another over Bluetooth, and a ranking of trust
  finds the made-up ones. It doesn't defend against cheating that is planned ahead.
- **QR codes in class** [14]. Of 125 students, 39% knew a way round checking in by QR code.

**Here.** That is why an answer comes with a rating, and why a site can have
[a screen with codes](protocol.md#10-site-codes). Each code is signed, lasts 30 seconds, and has to be
sealed in the phone and at the server within three minutes. So a photo of it is no use later, and nobody
can look one up afterwards. A friend at the site who passes it on at once still gets through.

## 9. Proofs about places

| Work | What it proves | Why the position can be believed |
|---|---|---|
| Ernstberger and others [15] | The position lies in a cell of a hexagonal grid | Left open. The paper estimates what three ways would cost |
| Babel and Sedlmeir [16] | The place in a digital identity document lies inside a shape. Each corner costs 333 constraints | Whoever issued the document signed it |
| Bogdanov and others [17] | How long a car's route was, and how much of it lay in a set of circles | A sealed device in the car signs the GPS |
| Girish and others [12] | Where somebody was, or wasn't, at several times | Quantum messages, which phones can't send |

**Here.** The circuit does less geometry than some of these: a circle cut by up to eight straight edges, in
3,590 constraints. What QueryGuard adds is around the proof. The reading was sealed before anybody asked,
the answers together can't place a phone too closely, and a rating says how far to trust the evidence.

In the parts we read, none of these works looks at what many proofs give away together. That doesn't mean
nobody has.

## 10. A log that can't be rewritten

- **The standard for logs of website certificates** [18] keeps the entries in a tree of hashes. One short
  proof shows that an entry is in it, and another that a later tree only added to an earlier one. A log
  could still show different people different trees. That comes out only if they compare, and the standard
  leaves open how.

**Here** [the server's log](protocol.md#12-the-signed-log) of questions, answers and permissions uses the
same tree and both proofs. Phones and dashboards check them by themselves, and a receipt carries them.
Comparing is up to people, as in the standard.

## 11. The law in India, and who needs this

The Digital Personal Data Protection Act of 2023 [19] got its Rules on 14 November 2025, with eighteen
months to comply [20].

| What the law asks for | What is here |
|---|---|
| A notice that lists the data, the purpose, the rights and where to complain, in English or a language of the Constitution's Eighth Schedule | "Your location, on your phone", in English, Hindi and Marathi |
| Taking a permission back is as easy as giving it | One switch on the phone |
| The organisation can show that it had consent | The phone signs every yes and no, and the log keeps them |
| A summary of the data and of who got it; correction; erasure; answered within ninety days | A copy of everything the server has, and erasure, without waiting. Correction isn't offered, because a sealed reading can't be changed |
| Logs are kept for at least a year | One year |

This is our own reading of the law, not legal advice.

**The need is real.** In 2025 Haryana told its health staff to mark attendance with an app that uses GPS
and face recognition, and raises an alert if they go more than 500 m from work. Their associations objected
to the loss of privacy [21], and doctors held a 24-hour hunger strike when pay was tied to it [22]. In
January 2026 the Patna High Court upheld GPS attendance for medical college teachers [23]. An employer has
a fair reason to check attendance, and people have a fair reason not to be followed.

## 12. Found, but not used yet

| Idea | What it would add | What it takes |
|---|---|---|
| Google's Play Integrity [24] | The server learns that the app is the real one, on a genuine phone. It says nothing about the position, or about who holds the phone | The Android app |
| The mock-location flag, the network's position, the signals' strength [11] | More fakes are caught | The Android app |
| A nullifier for verifiers, like Semaphore's for people [25] | One organisation behind several names counts once. The lab [measured what that does](attack-lab.md#h3-organisations-that-pool) | One secret for each organisation, tied to the admin |
| Noise on headcounts [10] | A guarantee instead of rules | Deciding how wrong a number may be |
| Others who countersign the log [26] | The server can't show different people different logs without being found out | Somebody else who runs a small server |
| NFC or Bluetooth at the site [27] | Harder to pass on than a picture, though relays exist for those too | A tag or beacon at each site |
| An attacker who knows people's habits [2] | A harder test in the lab | Habits, learned from real traces |
| A ceremony for the circuits' keys [28] | Nobody can forge proofs, as long as one of those taking part is honest | Several people |

Semaphore's nullifier is a hash of a topic and a person's secret, so the same person can't be counted twice
on one topic. A headcount's mark works the same way.

## 13. Twelve fields, and what they ask for

What we read about the fields on the website's **Industries** pages, and what came of it. Much of it is
only search results or parts of a page, as [the list](#sources) says. It isn't legal advice, and QueryGuard
doesn't promise that a rule is met.

| Field | What was found | What it changed |
|---|---|---|
| Home care, United States | Electronic visit verification asks for six things: the service, who got it, who gave it, the date, the place, and when it began and ended. It has to work without a connection, and a visit entered by hand needs a reason and a trail [29] | Marks by hand carry a reason and stay beside what the phone showed. Phones record offline. The page says that such programmes want more than a place and a time |
| Vehicles and staff, France | The data protection authority: nothing outside working hours, staff can switch it off, two months as a rule, a year to prove visits, five for working time [30] | Quiet hours, a pause, and a setting for how long answers are kept |
| Public works, India | The NMMS app takes two photographs with a position each day [31], and the ministry itself reported misuse, such as photographs of photographs [32] | Marks by hand for people without a phone, and site screens. The page says that crews who share a phone need the roll on paper |
| Betting, Massachusetts | A place is checked again after five minutes near the state's border, and by a certified lab [33] | Zones up to 1,000 km across, "outside" questions and questions "throughout". The page says that QueryGuard isn't certified |
| Forestry and farming, European Union | Plots of more than four hectares are given as polygons, in GeoJSON, with six decimals [34], and records are kept for five years [35] | Zones are imported and exported as GeoJSON. Answers can be kept for up to ten years |
| Working from abroad | The OECD's comments of November 2025 look at whether somebody works from there for half their time or more [36] | A region as a zone, with one question a day instead of a trace |
| Lending, India | The central bank asked for the position of places that take payments [37] | An idea for the insurance and lending page. Whether the rule is still in force wasn't checked |

**Other software.** Webhooks follow the Standard Webhooks rules [38], so that existing libraries can check
them: an id, a time and an HMAC over both and the message. From OWASP's advice [39]: only HTTPS, no
addresses inside a private network, no following of redirects, and a short wait. A message names the
question and never the phone, so a receiver that leaks gives little away.

**Running it.** SQLite can carry a server in earnest if one process writes, and copies are made while it
runs [40]. Limits for each caller, and never more data in an answer than asked for, are on OWASP's list for
APIs [41].

## 14. Looked for, and not found

- **A paper on proving how long somebody stayed,** without showing where. Asking "in parts" is our own way:
  the time is cut into equal stretches, and each one needs a proof.
- **Whether a page counts as secure after somebody clicks past a certificate warning.** That decides whether
  a phone gets GPS and keys over the local network. We tried it in Chrome and Edge 159 on a computer: keys,
  GPS, the camera and storage work, and only service workers are refused. Phones haven't been tried.

## Sources

**In full** and **in part** say how much was read. **Abstract** means only that. **Search only** means that
only a search result was seen.

| | Source | Read |
|---|---|---|
| 1 | K. Dhondt, V. Le Pochat, Y. Dimova, W. Joosen, S. Volckaert, [Swipe Left for Identity Theft: An Analysis of User Data Privacy Risks on Location-based Dating Apps](https://www.usenix.org/conference/usenixsecurity24/presentation/dhondt), USENIX Security 2024 | In part |
| 2 | R. Shokri, G. Theodorakopoulos, J.-Y. Le Boudec, J.-P. Hubaux, [Quantifying Location Privacy](https://www.comp.nus.edu.sg/%7Ereza/files/Shokri-SP2011.pdf), IEEE Symposium on Security and Privacy 2011 | In part |
| 3 | K. Chatzikokolakis, C. Palamidessi, M. Stronati, [A Predictive Differentially-Private Mechanism for Mobility Traces](https://arxiv.org/abs/1311.4008), 2014 | In part |
| 4 | Android Open Source Project, [LocationFudger.java](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/services/core/java/com/android/server/location/fudger/LocationFudger.java) | In part |
| 5 | W. U. Hassan, S. Hussain, A. Bates, [Analysis of Privacy Protections in Fitness Tracking Social Networks](https://www.usenix.org/conference/usenixsecurity18/presentation/hassan), USENIX Security 2018 | In part |
| 6 | K. Dhondt, V. Le Pochat, A. Voulimeneas, W. Joosen, S. Volckaert, [A Run a Day Won't Keep the Hacker Away](https://lepoch.at/files/epz-inference-attacks-ccs22.pdf), ACM CCS 2022 | In part |
| 7 | P. Tholoniat and others, [Beyond Per-Querier Budgets](https://arxiv.org/abs/2506.05290), SOSP 2025 | In part |
| 8 | T. Schnitzler, K. Kohls, E. Bitsikas, C. Pöpper, [Hope of Delivery: Extracting User Locations From Mobile Instant Messengers](https://arxiv.org/abs/2210.10523), NDSS 2023 | Abstract |
| 9 | A. El-Yahyaoui, M. Erradi, [A Resilient Randomization Technique Against ML-Driven Timing Side Channel Attack on Mobile Location](https://www.scitepress.org/publishedPapers/2025/134579/pdf/index.html), SECRYPT 2025, pp. 61-71 | In full |
| 10 | A. Pyrgelis, C. Troncoso, E. De Cristofaro, [Knock Knock, Who's There? Membership Inference on Aggregate Location Data](https://arxiv.org/abs/1708.06145), NDSS 2018 | In part |
| 11 | R. Argo, A. Nardin, A. Minetto, P. Closas, [GNSS Spoofing in Mobile Devices: A Survey on Impact and Countermeasures](https://arxiv.org/abs/2610.01294), 2026 | In part |
| 12 | U. Girish, G. Gluch, S. Goldwasser, T. Malkin, L. Orshansky, H. Yuen, [Private proofs of when and where](https://arxiv.org/abs/2601.18961), 2026. In the report as [7] | In part |
| 13 | R. De Viti, P. Ingo, I. Sheff, P. Druschel, D. Garg, [ProLoc: Robust Location Proofs in Hindsight](https://arxiv.org/abs/2404.04297), 2024 | In part |
| 14 | Y. K. Hooi, K. S. Kalid, S. Tachmammedov, [Multi-factor attendance authentication system](https://doi.org/10.15282/ijsecs.4.2.2018.5.0049), IJSECS 4(2), 2018, pp. 62-79 | In part |
| 15 | J. Ernstberger, C. Zhang, L. Ciprian, P. Jovanovic, S. Steinhorst, [Zero-Knowledge Location Privacy via Accurate Floating-Point SNARKs](https://arxiv.org/abs/2404.14983), IEEE S&P 2025. In the report as [1] | In part |
| 16 | M. Babel, J. Sedlmeir, [Bringing data minimization to digital wallets at scale with general-purpose zero-knowledge proofs](https://arxiv.org/abs/2301.00823), 2023 | In part |
| 17 | D. Bogdanov, E. Brito, A. Jaakson, P. Laud, R.-M. Rebane, [Zero-Knowledge Proof-of-Location Protocols for Vehicle Subsidies and Taxation Compliance](https://arxiv.org/abs/2506.16812), SP2I 2025 | In part |
| 18 | [RFC 9162: Certificate Transparency Version 2.0](https://www.rfc-editor.org/rfc/rfc9162.html), sections 2.1.3, 2.1.4 and 11.3 | In part |
| 19 | The DPDP Act, 2023, sections [5](https://www.dpdpa.com/dpdpa2023/chapter-2/section5.html) to 7, 11 and 12, and [Rule 3](https://www.dpdpa.com/dpdparules/rule3.html) of 2025. The year for logs is from [a law firm's article](https://www.legal500.com/intelligence/india/privacy/a-closer-look-at-the-dpdp-rules-2025) | In part |
| 20 | Government of India, [DPDP Rules, 2025 Notified](https://static.pib.gov.in/WriteReadData/specificdocs/documents/2025/nov/doc20251117695301.pdf), 17 November 2025 | In part |
| 21 | The Tribune, [Geo-fencing attendance app faces resistance from health employees](https://www.tribuneindia.com/news/haryana/geo-fencing-attendance-app-faces-resistance-from-health-employees), 28 June 2025 | In full |
| 22 | Medical Dialogues, [Haryana doctors launch hunger strike against geo-fencing attendance system](https://medicaldialogues.in/news/health/doctors/haryana-doctors-launch-hunger-strike-against-geo-fencing-attendance-system-154297), 30 August 2025 | In full |
| 23 | LiveLaw, [on the Patna High Court's decision](https://www.livelaw.in/high-court/patna-high-court/patna-high-court-aadhaar-gps-attendance-medical-colleges-519631), 19 January 2026 | In part |
| 24 | Google, [Play Integrity API](https://developer.android.com/google/play/integrity/overview) and [its verdicts](https://developer.android.com/google/play/integrity/verdicts). In the report as [10] | In part |
| 25 | Semaphore, [Glossary](https://docs.semaphore.pse.dev/glossary) | In full |
| 26 | C2SP, [Transparency log cosignatures](https://github.com/C2SP/C2SP/blob/main/tlog-cosignature.md) | Search only |
| 27 | [Practical relay attacks on Apple's AirTags](https://arxiv.org/abs/2604.10138), 2026; NXP, [tags that sign each tap](https://www.nxp.jp/docs/en/application-note/AN12196.pdf) | Search only |
| 28 | iden3, [snarkjs](https://github.com/iden3/snarkjs), on how to hold such a ceremony | Search only |
| 29 | Centers for Medicare & Medicaid Services, [EVV best practices](https://www.medicaid.gov/medicaid/program-integrity/download/EVV_Best_Practices_State_Briefing_Deck_Dec_2026.pdf), December 2026 | In part |
| 30 | CNIL, [La géolocalisation des véhicules des salariés](https://www.cnil.fr/fr/la-geolocalisation-des-vehicules-des-salaries), 30 May 2023 | In full |
| 31 | Government of India, [on the National Mobile Monitoring System](https://pib.gov.in/PressReleasePage.aspx?PRID=2110305); The Wire, [Two photos or no pay](https://thewire.in/labour/two-photos-or-no-pay-how-the-nmms-app-has-reduced-mgnregs-to-a-farce) | Search only |
| 32 | Down To Earth, [on the ministry's findings of misuse](https://www.downtoearth.org.in/governance/rural-ministry-backtracks-on-digital-first-attendance-system-for-mgnregs-workers-after-misuse-and-manipulation-instances) | Search only |
| 33 | Massachusetts Gaming Commission, [205 CMR 243](https://massgaming.com/wp-content/uploads/205-CMR-243.00.pdf), the rules on location | In part |
| 34 | European Commission, [GeoJSON file description](https://eudr.webcloud.ec.europa.eu/tracesnt/help/eudr-documentation/operator/geojson-description.html) for the deforestation regulation | Search only |
| 35 | European Commission, [Traceability and geolocation](https://green-forum.ec.europa.eu/nature-and-biodiversity/deforestation-regulation-implementation/traceability-and-geolocation-commodities-subject-eudr_en) | Search only |
| 36 | [Ogletree Deakins](https://ogletree.com/insights/cross-border-remote-work-and-permanent-establishment-mitigating-risk-for-multinational-employers/) and [KPMG](https://kpmg.com/us/en/articles/2026/oecd-commentary-home-office.html) on the OECD's comments | Search only |
| 37 | Reserve Bank of India, [on geo-tagging](https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12260&Mode=0) | Search only |
| 38 | [Standard Webhooks](https://raw.githubusercontent.com/standard-webhooks/standard-webhooks/main/spec/standard-webhooks.md), the specification | In full |
| 39 | OWASP, [Webhook Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Webhook_Security_Cheat_Sheet.html) | In full |
| 40 | Litestream, [Tips](https://litestream.io/tips/) for SQLite on servers | Search only |
| 41 | OWASP, [API Security Top 10](https://owasp.org/API-Security/) | Search only |
