"""The attack lab (phase 6): attackers that question a phone to find out where it is.

The phone is the project's own code (sim/phone.ts). Everything here is the other side: what a
verifier can ask, what it can conclude, and how the experiments measure it. No attacker sees
where the phone is; only the experiment that scores it does.
"""

import os

# NumPy would start a thread per processor for every small sum here, which only slows them
# down, most of all with two attacks running at once. Set before NumPy is first imported.
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
