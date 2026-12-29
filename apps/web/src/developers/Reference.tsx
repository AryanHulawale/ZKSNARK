// Every address of the API, drawn from what the server itself says about it.

import { useEffect, useState, type ReactNode } from "react";
import { get, describe } from "../shared/http.ts";
import { Icon } from "../shared/Icon.tsx";
import { Badge, Card, Empty, Note, PageHead } from "../shared/ui.tsx";
import { rowsOf, typeOf, type Schema, type Word } from "./fields.ts";
import { Line, Prose } from "./Prose.tsx";
import { groupsOf, type Doc, type Operation } from "./reference.ts";

const ADDRESS = "/api/openapi.json";
const NEEDS: Record<string, string> = { token: "Needs the account's token", phone: "Signed by the phone", admin: "Signed by the admin" };
const objectId = (name: string) => `object-${name}`;

export function Reference() {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  useEffect(() => void get<Doc>(ADDRESS).then(setDoc, (error: unknown) => setProblem(describe(error))), []);
  // A link to an object leads out of what was searched for.
  useEffect(() => {
    const all = () => setTyped("");
    window.addEventListener("hashchange", all);
    return () => window.removeEventListener("hashchange", all);
  }, []);
  const groups = doc ? groupsOf(doc, typed) : [];
  return (
    <>
      <PageHead
        title="API reference"
        actions={
          <a className="button secondary" href={ADDRESS} download="queryguard-openapi.json">
            <Icon name="download" />
            OpenAPI file
          </a>
        }
      >
        For a program in any language. The file describes the same for tools that read OpenAPI 3.1.
      </PageHead>
      <div className="stack">
        {problem && (
          <Note tone="bad" alert>
            {problem} Open this page again in a moment.
          </Note>
        )}
        {doc && (
          <>
            <Note>
              Send your account's token with every request: <code>Authorization: Bearer qgv_…</code>. Times are in Unix seconds, and lengths in metres.
            </Note>
            <label className="search-field">
              <Icon name="search" size={16} />
              <input type="search" aria-label="Find an address" placeholder="Find an address, such as headcounts" value={typed} onChange={(e) => setTyped(e.target.value)} />
            </label>
            {groups.length === 0 && (
              <Card>
                <Empty icon="search" title="No address fits that">
                  Try one word of what it does.
                </Empty>
              </Card>
            )}
            {groups.map(({ name, says, operations }) => (
              <Card key={name} title={name} about={says} flush>
                <ul className="rows operations">
                  {operations.map((o) => (
                    <li key={o.operationId}>
                      <Fold id={o.operationId} head={<OperationHead operation={o} />}>
                        <Details operation={o} />
                      </Fold>
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
            {!typed.trim() && (
              <Card title="Objects" about="What the answers above are made of." flush>
                <ul className="rows operations">
                  {Object.entries(doc.components.schemas).map(([name, schema]) => (
                    <li key={name}>
                      <Fold id={objectId(name)} head={<strong>{name}</strong>}>
                        {schema.description && (
                          <p>
                            <Line text={schema.description} />
                          </p>
                        )}
                        <Fields schema={schema} />
                      </Fold>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </>
        )}
      </div>
    </>
  );
}

// Opens at a click, and when a link on the page leads to it. What is in it is only drawn then.
function Fold({ id, head, children }: { id: string; head: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(() => location.hash === `#${id}`);
  useEffect(() => {
    const look = () => {
      if (location.hash !== `#${id}`) return;
      setOpen(true);
      document.getElementById(id)?.scrollIntoView();
    };
    look();
    window.addEventListener("hashchange", look);
    return () => window.removeEventListener("hashchange", look);
  }, [id]);
  return (
    <details id={id} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        {head}
        <Icon name="chevron" size={16} />
      </summary>
      {open && <div className="operation-body">{children}</div>}
    </details>
  );
}

const OperationHead = ({ operation: { method, path, summary } }: { operation: Operation }) => (
  <>
    <span className={`method ${method.toLowerCase()}`}>{method}</span>
    <span className="operation-name">
      <code>{path}</code>
      <span className="sub">{summary}</span>
    </span>
  </>
);

function Details({ operation: { description, security, parameters = [], requestBody, responses } }: { operation: Operation }) {
  const needs = security.flatMap((one) => Object.keys(one)).map((name) => NEEDS[name] ?? name);
  const body = requestBody?.content["application/json"]?.schema;
  return (
    <>
      <p>{needs.length > 0 ? needs.map((need) => <Badge key={need} icon="key">{need}</Badge>) : <Badge icon="globe">Anybody may ask this</Badge>}</p>
      {description && <Prose text={description} />}
      {parameters.length > 0 && (
        <>
          <h3>In the address</h3>
          <ul className="fields">
            {parameters.map(({ name, required, description, schema }) => (
              <Field key={name} name={name} type={typeOf(schema)} optional={!required} says={description} />
            ))}
          </ul>
        </>
      )}
      {body && (
        <>
          <h3>What you send, as JSON</h3>
          <Fields schema={body} />
        </>
      )}
      <h3>What comes back</h3>
      <ul className="api-answers">
        {Object.entries(responses).map(([status, { description, content }]) => (
          <li key={status}>
            <strong className="numbers">{status}</strong>
            <div>
              <Prose text={description} />
              {Object.entries(content ?? {}).map(([kind, { schema }]) => (kind === "application/json" ? <Fields key={kind} schema={schema} /> : <p key={kind} className="sub">{kind}</p>))}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function Fields({ schema }: { schema: Schema }) {
  const rows = rowsOf(schema);
  if (rows.length === 0) {
    return (
      <p className="sub">
        <Type words={typeOf(schema)} />
      </p>
    );
  }
  return (
    <ul className="fields">
      {rows.map((row) => (
        <Field key={row.name} {...row} />
      ))}
    </ul>
  );
}

const Field = ({ name, type, optional, says }: { name: string; type: readonly Word[]; optional: boolean; says?: string }) => (
  <li>
    <code>{name}</code>{" "}
    <span className="field-type">
      <Type words={type} />
      {optional && ", can be left out"}
    </span>
    {says && (
      <span className="sub">
        <Line text={says} />
      </span>
    )}
  </li>
);

const Type = ({ words }: { words: readonly Word[] }) =>
  words.map(({ text, object }, i) =>
    object ? (
      <a key={i} href={`#${objectId(object)}`}>
        {text}
      </a>
    ) : (
      text
    ),
  );
