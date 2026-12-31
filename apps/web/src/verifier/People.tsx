// The people this verifier asks about, and whose phone is whose. An invitation is a link: the
// phone that opens it lets this verifier ask, and shows up here as that person's.

import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { inviteLink, newCode } from "#core/invite.ts";
import type { AccountJson, PhonesJson } from "#core/wire.ts";
import { Link } from "../router.tsx";
import { Copyable } from "../shared/Copyable.tsx";
import { Confirm, Dialog } from "../shared/Dialog.tsx";
import { useDoor } from "../shared/door.ts";
import { FileBox, openFile } from "../shared/FilePick.tsx";
import { saveFile } from "../shared/files.ts";
import { dayClock, plural, shortId } from "../shared/format.ts";
import { describe } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import { Print } from "../shared/Print.tsx";
import { QrCode } from "../shared/QrCode.tsx";
import { onThisComputer } from "../shared/server.ts";
import { hosted, inThisBrowser, spaceLink } from "../shared/space.ts";
import { say } from "../shared/toast.tsx";
import { Badge, Card, Empty, Note, type Tone } from "../shared/ui.tsx";
import type { IconName } from "../shared/icons.ts";
import type { Desk } from "./desk.ts";
import { byName, called, groupsOf, linksToCsv, listFromFile, listToCsv, LONGEST, MAX_PEOPLE, personFor, standingOf, type FromFile, type Person, type Standing } from "./people.ts";

const PAGE = 100;
const MANY = 5; // problems told one by one

const STANDS: Record<Standing, { tone: Tone; icon?: IconName; word: string }> = {
  ready: { tone: "good", icon: "check", word: "Lets you ask" },
  stopped: { tone: "bad", icon: "lock", word: "Doesn't let you ask any more" },
  invited: { tone: "wait", icon: "clock", word: "Invited" },
  none: { tone: "plain", word: "No phone yet" },
};

const FILTERS = [
  ["all", "Everybody"],
  ["ready", "Phone ready"],
  ["none", "Without a phone"],
] as const;

type Open = { what: "add" | "import" | "links" } | { what: "edit" | "invite" | "remove"; person: Person } | { what: "whose"; deviceId: string };

export function People({ me, phones, desk }: { me: AccountJson; phones: PhonesJson; desk: Desk }) {
  const { people, twice, setPeople } = desk;
  const [open, setOpen] = useState<Open | null>(null);
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  const [shown, setShown] = useState(PAGE);
  const close = () => setOpen(null);
  const link = useInviteLink(me.verifierId);

  const allowed = useMemo(() => new Set(phones.devices.map((d) => d.deviceId)), [phones.devices]);
  const groups = groupsOf(people);
  const wanted = search.trim().toLowerCase();
  const found = people
    .filter((p) => !group || p.group === group)
    .filter((p) => filter === "all" || (standingOf(p, allowed) === "ready") === (filter === "ready"))
    .filter((p) => !wanted || [p.name, p.number, p.group].some((text) => text.toLowerCase().includes(wanted)))
    .sort(byName);
  const known = new Set(people.map((p) => p.deviceId));
  const strangers = phones.devices.filter((d) => !known.has(d.deviceId));
  const without = found.filter((p) => ["none", "invited"].includes(standingOf(p, allowed)));

  // Everybody listed who has no phone here gets an invitation, unless they have one already.
  async function inviteAll() {
    const ids = new Set(without.map((p) => p.id));
    await setPeople((now) => (now.some((p) => ids.has(p.id) && !p.code) ? now.map((p) => (ids.has(p.id) && !p.code ? { ...p, code: newCode() } : p)) : now));
    setOpen({ what: "links" });
  }

  const add = (
    <button className="button" onClick={() => setOpen({ what: "add" })}>
      <Icon name="plus" />
      Add a person
    </button>
  );
  const bring = (
    <button className="button secondary" onClick={() => setOpen({ what: "import" })}>
      <Icon name="upload" />
      Import a list
    </button>
  );

  return (
    <>
      {strangers.length > 0 && (
        <Card title={`${plural(strangers.length, "phone lets", "phones let")} you ask, and ${strangers.length === 1 ? "isn't" : "aren't"} on your list`} about="Their owners allowed you without an invitation. Ask them for the phone's id, which is on its Privacy page." flush>
          <ul className="rows strangers">
            {strangers.slice(0, PAGE).map((d) => (
              <li key={d.deviceId}>
                <span>
                  <span className="id">{d.deviceId}</span>
                  <span className="sub">Allowed you on {dayClock(d.since)}</span>
                </span>
                <button className="button secondary compact" onClick={() => setOpen({ what: "whose", deviceId: d.deviceId })}>
                  Say whose it is
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {people.length === 0 ? (
        <Card>
          <Empty
            icon="people"
            title="Nobody on your list yet"
            actions={
              <>
                {add}
                {bring}
              </>
            }
          >
            Add the people you ask about, and give each an invitation for their phone. The list stays in this browser: the server only ever sees phones, never names.
          </Empty>
        </Card>
      ) : (
        <Card
          flush
          title={plural(people.length, "person", "people")}
          about={`${people.filter((p) => standingOf(p, allowed) === "ready").length} with a phone that lets you ask`}
          actions={
            <>
              <button className="button secondary" onClick={() => saveFile("people.csv", `\uFEFF${listToCsv(people)}`, "text/csv")}>
                <Icon name="download" />
                Export
              </button>
              {bring}
              {add}
            </>
          }
          foot={
            <>
              {without.length > 0 && (
                <button className="button secondary compact" onClick={() => void inviteAll()}>
                  <Icon name="qr" size={16} />
                  Invitations for {without.length === 1 ? "the one" : `all ${without.length}`} without a phone
                </button>
              )}
              {found.length > shown && (
                <button className="text-button" onClick={() => setShown(shown + 5 * PAGE)}>
                  Show more
                </button>
              )}
              <p className="quiet small">Names stay in this browser. To go on in another one, save a copy: press your account's name at the top.</p>
            </>
          }
        >
          <div className="list-tools">
            <label className="search-field">
              <Icon name="search" size={16} />
              <input type="search" aria-label="Find a person" placeholder="Find a name or number" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            {groups.length > 0 && (
              <select aria-label="Group" value={group} onChange={(e) => setGroup(e.target.value)}>
                <option value="">All groups</option>
                {groups.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            )}
            <select aria-label="Phone" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
              {FILTERS.map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          </div>
          {found.length === 0 ? (
            <Empty icon="search" title="Nobody fits that">
              Try another name, or another group.
            </Empty>
          ) : (
            <div className="table-scroll">
              <table className="table people-table">
                <thead>
                  <tr>
                    <th scope="col">Person</th>
                    <th scope="col">Group</th>
                    <th scope="col">Phone</th>
                    <th scope="col">
                      <span className="visually-hidden">What you can do</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {found.slice(0, shown).map((p) => (
                    <PersonRow key={p.id} person={p} stands={standingOf(p, allowed)} twice={twice.has(p.id)} onOpen={(what) => setOpen({ what, person: p })} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {open?.what === "add" && (
        <PersonDialog
          title="Add a person"
          yes="Add"
          person={personFor({ group })}
          groups={groups}
          onSave={async (person) => {
            if (people.length >= MAX_PEOPLE) throw new Error(`A list holds ${MAX_PEOPLE} people at most.`);
            await setPeople((now) => [...now, person]);
            setOpen({ what: "invite", person });
          }}
          onClose={close}
        />
      )}
      {open?.what === "edit" && (
        <PersonDialog
          title={`Change ${open.person.name}`}
          yes="Save"
          person={open.person}
          groups={groups}
          onSave={async ({ id, name, number, group }) => {
            await setPeople((now) => now.map((p) => (p.id === id ? { ...p, name, number, group } : p)));
            close();
          }}
          onClose={close}
        />
      )}
      {open?.what === "remove" && (
        <Confirm
          title={`Take ${open.person.name} off your list?`}
          yes="Take off"
          danger
          onYes={() => {
            void setPeople((now) => now.filter((p) => p.id !== open.person.id));
            close();
          }}
          onNo={close}
        >
          <p>Sheets that have them on it keep the name. Their phone goes on letting you ask until its owner turns that off.</p>
        </Confirm>
      )}
      {open?.what === "invite" && <InviteDialog person={people.find((p) => p.id === open.person.id) ?? open.person} link={link} me={me} desk={desk} onClose={close} />}
      {open?.what === "links" && <LinksDialog people={without} link={link} me={me} onClose={close} />}
      {open?.what === "import" && <ImportDialog people={people} onTake={(next) => void setPeople(() => next).then(close)} onClose={close} />}
      {open?.what === "whose" && <WhoseDialog deviceId={open.deviceId} desk={desk} onClose={close} />}
    </>
  );
}

function PersonRow({ person, stands, twice, onOpen }: { person: Person; stands: Standing; twice: boolean; onOpen: (what: "edit" | "invite" | "remove") => void }) {
  const { word, ...look } = STANDS[stands];
  return (
    <tr>
      <td>
        <strong>{person.name}</strong>
        {person.number && <span className="sub">{person.number}</span>}
      </td>
      <td>{person.group || <span className="quiet">None</span>}</td>
      <td>
        <Badge {...look}>{word}</Badge>
        {person.deviceId && <span className="sub id">{shortId(person.deviceId)}</span>}
        {twice && <span className="sub error">Two phones took up this invitation. The first one counts. Make a new one if that isn't theirs.</span>}
      </td>
      <td className="row-actions">
        <button className={stands === "none" ? "button secondary compact" : "button quiet compact"} onClick={() => onOpen("invite")}>
          {stands === "ready" ? "New phone" : "Invite"}
        </button>
        <button className="button quiet square compact" aria-label={`Change ${person.name}`} title="Change" onClick={() => onOpen("edit")}>
          <Icon name="edit" size={16} />
        </button>
        <button className="button quiet square compact" aria-label={`Take ${person.name} off the list`} title="Take off the list" onClick={() => onOpen("remove")}>
          <Icon name="trash" size={16} />
        </button>
      </td>
    </tr>
  );
}

function PersonDialog(props: { title: string; yes: string; person: Person; groups: string[]; onSave: (person: Person) => Promise<void>; onClose: () => void }) {
  const { title, yes, groups, onSave, onClose } = props;
  const [person, setPerson] = useState(props.person);
  const [problem, setProblem] = useState<string | null>(null);
  const form = useId();
  async function submit(event: FormEvent) {
    event.preventDefault();
    const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
    await onSave({ ...person, name: tidy(person.name), number: tidy(person.number), group: tidy(person.group) }).catch((e) => setProblem(describe(e)));
  }
  const field = (key: keyof typeof LONGEST, label: string, more: object = {}) => (
    <div className="field">
      <label htmlFor={`${form}-${key}`}>{label}</label>
      <input id={`${form}-${key}`} type="text" autoComplete="off" maxLength={LONGEST[key]} value={person[key]} onChange={(e) => setPerson({ ...person, [key]: e.target.value })} {...more} />
    </div>
  );
  return (
    <Dialog
      title={title}
      onClose={onClose}
      foot={
        <button className="button" type="submit" form={form} disabled={!person.name.trim()}>
          {yes}
        </button>
      }
    >
      <form id={form} onSubmit={submit}>
        {field("name", "Name", { autoFocus: true, required: true })}
        {field("number", "Number (optional)", { placeholder: "Roll, staff or customer number" })}
        {field("group", "Group (optional)", { placeholder: "A class, a team, a shift", list: `${form}-groups` })}
        <datalist id={`${form}-groups`}>
          {groups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
      </form>
    </Dialog>
  );
}

// ---------------- invitations ----------------

// The address an invitation opens on the invited phone. A server on this computer can be
// reached from a phone only through its door, and only while that is open.
type InviteTo = { linkFor: (code: string) => string; onlyHere: boolean };

function useInviteLink(verifierId: string): InviteTo {
  const door = useDoor();
  const outside = door.state?.open?.addresses[0];
  const page = inThisBrowser() ? `${location.origin}/phone` : hosted ? spaceLink("/phone") : `${onThisComputer() ? (outside ?? location.origin) : location.origin}/phone`;
  return { linkFor: (code) => inviteLink(page, { verifierId, code }), onlyHere: inThisBrowser() || (!hosted && onThisComputer() && !outside) };
}

const OnlyHere = ({ links = "this link only works" }) => (
  <Note tone="wait">
    {hosted ? (
      <>
        So far {links} in this browser. <Link to="/account">Create an account</Link> first, and it will work on any phone.
      </>
    ) : (
      <>
        So far {links} in a browser on this computer. <Link to="/connect">Let phones in</Link> first, and it will work on phones on the same Wi-Fi.
      </>
    )}
  </Note>
);

function InviteDialog({ person, link, me, desk, onClose }: { person: Person; link: InviteTo; me: AccountJson; desk: Desk; onClose: () => void }) {
  const [asked, setAsked] = useState(false);
  const make = () => desk.setPeople((now) => now.map((p) => (p.id === person.id ? { ...p, code: newCode() } : p)));
  const taken = person.deviceId !== undefined && !asked;
  if (!person.code || taken) {
    return (
      <Dialog
        title={taken ? `A new phone for ${person.name}` : `Invite ${person.name}`}
        onClose={onClose}
        foot={
          <button className="button" onClick={() => void make().then(() => setAsked(true))}>
            Make {taken ? "a new" : "an"} invitation
          </button>
        }
      >
        <p>
          {taken
            ? "The phone they have now goes on counting as theirs until another one takes up the new invitation."
            : `You get a link that is only for ${person.name}. The phone that opens it lets ${me.name} ask, and shows up here as theirs.`}
        </p>
      </Dialog>
    );
  }
  const address = link.linkFor(person.code);
  return (
    <Dialog
      title={`Invite ${person.name}`}
      onClose={onClose}
      foot={
        <>
          <button className="button secondary" onClick={() => void make().then(() => say("New invitation made. The one before doesn't count any more."))}>
            Make another one
          </button>
          <button className="button" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="invite">
        <QrCode text={address} label={`An invitation for ${person.name}`} />
        <div className="stack">
          <p>
            Have {person.name} scan this with their phone's camera, or send them the link. Give it to nobody else: the first phone that takes it up counts as theirs.
          </p>
          <Copyable value={address} what="Link" />
          {typeof navigator.share === "function" && (
            <button className="button secondary" onClick={() => void navigator.share({ title: `${me.name} on QueryGuard`, url: address }).catch(() => {})}>
              <Icon name="link" />
              Share it
            </button>
          )}
        </div>
      </div>
      {link.onlyHere && <OnlyHere />}
    </Dialog>
  );
}

function LinksDialog({ people, link, me, onClose }: { people: Person[]; link: InviteTo; me: AccountJson; onClose: () => void }) {
  const [printing, setPrinting] = useState(false);
  const invited = people.filter((p) => p.code);
  return (
    <Dialog title={`Invitations for ${plural(invited.length, "person", "people")}`} onClose={onClose}>
      <p className="quiet dialog-lead">Each link is for one person, and the first phone that takes it up counts as theirs. So hand every one to its own person.</p>
      <div className="export-kinds">
        <button className="button secondary" disabled={invited.length === 0} onClick={() => setPrinting(true)}>
          <Icon name="print" />
          <span>
            <strong>Print them</strong>
            <span className="sub">A slip with a code to scan for each person</span>
          </span>
        </button>
        <button className="button secondary" disabled={invited.length === 0} onClick={() => saveFile("invitations.csv", `\uFEFF${linksToCsv(invited, link.linkFor)}`, "text/csv")}>
          <Icon name="list" />
          <span>
            <strong>As a spreadsheet</strong>
            <span className="sub">Names and links, to send with your mail or message program</span>
          </span>
        </button>
      </div>
      {link.onlyHere && <OnlyHere links="these links only work" />}
      {printing && (
        <Print title={`Invitations from ${me.name}`} onDone={() => setPrinting(false)}>
          <div className="invitations">
            {invited.map((p) => (
              <section key={p.id} className="paper-slip">
                <QrCode text={link.linkFor(p.code!)} label="" />
                <div>
                  <h2>{p.name}</h2>
                  <p>{[p.number, p.group].filter(Boolean).join(", ")}</p>
                  <p>
                    Scan this with your phone's camera. {me.name} can then ask your phone whether you were in one of its zones. Your phone answers with a proof, and never
                    sends your location.
                  </p>
                </div>
              </section>
            ))}
          </div>
        </Print>
      )}
    </Dialog>
  );
}

// ---------------- whose phone is this? ----------------

export function WhoseDialog({ deviceId, desk, onClose }: { deviceId: string; desk: Desk; onClose: () => void }) {
  const { people, setPeople } = desk;
  const free = people.filter((p) => !p.deviceId).sort(byName);
  const [personId, setPersonId] = useState("");
  const [name, setName] = useState("");
  const form = useId();
  const picked = free.find((p) => p.id === personId);
  async function submit(event: FormEvent) {
    event.preventDefault();
    await setPeople((now) => (picked ? now.map((p) => (p.id === picked.id ? { ...p, deviceId } : p)) : called(now, deviceId, name.trim())));
    onClose();
  }
  return (
    <Dialog
      title="Whose phone is it?"
      onClose={onClose}
      foot={
        <button className="button" type="submit" form={form} disabled={!picked && !name.trim()}>
          Save
        </button>
      }
    >
      <form id={form} onSubmit={submit}>
        <p className="quiet dialog-lead">
          Its id is <span className="id">{deviceId}</span>. The owner finds it on the phone's Privacy page. Compare the two before you put a name to it.
        </p>
        {free.length > 0 && (
          <div className="field">
            <label htmlFor={`${form}-who`}>Somebody on your list</label>
            <select id={`${form}-who`} value={personId} onChange={(e) => setPersonId(e.target.value)}>
              <option value="">Choose a person</option>
              {free.map((p) => (
                <option key={p.id} value={p.id}>
                  {[p.name, p.number, p.group].filter(Boolean).join(", ")}
                </option>
              ))}
            </select>
          </div>
        )}
        {!picked && (
          <div className="field">
            <label htmlFor={`${form}-name`}>{free.length > 0 ? "Or somebody new" : "Name"}</label>
            <input id={`${form}-name`} type="text" autoComplete="off" maxLength={LONGEST.name} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
        )}
      </form>
    </Dialog>
  );
}

// ---------------- a list from a file ----------------

function ImportDialog({ people, onTake, onClose }: { people: Person[]; onTake: (people: Person[]) => void; onClose: () => void }) {
  const [read, setRead] = useState<(FromFile & { name: string }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  async function take(file: File) {
    setProblem(null);
    try {
      const { name, text } = await openFile(file);
      setRead({ name, ...listFromFile(text, people) });
    } catch (error) {
      setRead(null);
      setProblem(describe(error));
    }
  }
  return (
    <Dialog
      title="Import a list of people"
      onClose={onClose}
      foot={
        read && (
          <>
            <button className="button secondary" onClick={() => setRead(null)}>
              Another file
            </button>
            <button className="button" disabled={read.added + read.matched === 0} onClick={() => onTake(read.people)}>
              {read.added > 0 ? `Add ${plural(read.added, "person", "people")}` : `Update ${plural(read.matched, "person", "people")}`}
            </button>
          </>
        )
      }
    >
      {problem && <Note tone="bad">{problem}</Note>}
      {!read ? (
        <>
          <FileBox icon="people" title="Open a list" accept=".csv,.txt,text/csv" onTake={(file) => void take(file)}>
            A CSV file from any spreadsheet, with a column Name. Number and Group are optional.
          </FileBox>
          <Example name="people-example.csv" text={"Name,Number,Group\r\nAsha Rao,101,Day shift\r\nBilal Khan,102,Night shift\r\n"} />
        </>
      ) : (
        <>
          <Found>
            <li>
              <strong>{plural(read.added, "new person", "new people")}</strong>
            </li>
            {read.matched > 0 && (
              <li>
                <strong>{plural(read.matched, "person", "people")}</strong> on your list already. They keep their phones, and take their name, number and group from the file.
              </li>
            )}
          </Found>
          <Problems of={read.problems} />
        </>
      )}
    </Dialog>
  );
}

export const Found = ({ children }: { children: ReactNode }) => <ul className="in-the-file">{children}</ul>;

export function Problems({ of }: { of: readonly string[] }) {
  if (of.length === 0) return null;
  return (
    <Note tone="wait">
      <strong>{plural(of.length, "thing")} in the file couldn't be used</strong>
      <ul className="import-problems">
        {of.slice(0, MANY).map((p) => (
          <li key={p}>{p}</li>
        ))}
        {of.length > MANY && <li>and {of.length - MANY} more</li>}
      </ul>
    </Note>
  );
}

export const Example = ({ name, text }: { name: string; text: string }) => (
  <p className="quiet small example">
    Not sure how it should look?{" "}
    <button className="text-button" onClick={() => saveFile(name, `\uFEFF${text}`, "text/csv")}>
      Download an example
    </button>
  </p>
);
