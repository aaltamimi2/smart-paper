# How a film is written

These guides are what the AI reads when it writes an explainer film. They were drawn from a film that was written and
checked by hand, and they are meant for any paper: every example in them is about research that doesn't exist.

Each step of the work gets the guides it needs:

| Step | What it does | Guides |
| --- | --- | --- |
| plan | finds the question, the claims and the order of the figures | shapes, story, truth |
| gather | lists what the authors conclude, which limits they set, and which words need explaining | – |
| weigh | finds what the authors conclude about each idea, without knowing what the plan made of it | – |
| look | looks at each figure, and finds its panels and the spots worth pointing at | – |
| study | works out what a listener has to be told: who is who, how to read each figure, what one would expect to see | study, figures, truth |
| tell | writes the whole narration in one go | story, figures, voice, truth, example |
| edit | reads it as a listener would, with what code counted, and rewrites what is stiff, chapter by chapter | editing, figures, voice, truth, example |
| cover | reads the narration for what is missing from that list, and adds it | voice |
| measure | looks at each panel from close by, and measures again where the spots are that the film may circle; small ones once more, from closer still | – |
| circle | looks at each finished circle without knowing what it is for, then compares: one that misses is dropped | – |
| write | finds the proof for each sentence, and moves the stage | truth, sources, voice, stage |
| review | judges each sentence against the paper | – |
| mend | corrects what didn't hold up | truth, sources, voice, stage |

What each step is asked and how it answers is in `../filmPrompts.js`.

## Changing a guide

Edit the file here and run `npm run film:guide`, which copies the guides to `../filmGuide.js`, where the server reads them. A build does that too.

- Examples come from made-up papers of several fields. An example from a real paper ends up in films about other papers.
- One rule with a bad and a good line works better on a small model than three rules without.
- After a change, make films for papers of different kinds, and read them next to the papers.
