# Security

## Report a problem

Please don't open a public issue for something that could be used against people. On the
project's GitHub page, open **Security** and choose **Report a vulnerability**: only the
maintainers see it. Say what somebody could do with it and how to see it happen.

(For maintainers: this has to be switched on once, under *Settings, Security, Private
vulnerability reporting*.)

## What to know before relying on it

- Nobody independent has checked the code or the circuits yet.
- The circuits' keys are made on one computer. Whoever kept its random numbers could make
  false proofs. Where that matters, make them in a ceremony with several people.
- The phone's readings are its own word. The checks catch crude fakes, not patient ones
  ([docs/attack-lab.md](docs/attack-lab.md)).

What protects what, and against whom, is in [docs/protocol.md](docs/protocol.md). How to run a
server safely is in [docs/operations.md](docs/operations.md).
