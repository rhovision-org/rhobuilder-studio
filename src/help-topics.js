// The words of the Help menu: how to do things, and a short path for each kind
// of person. Only what really works on the page belongs here; when a button
// changes, change its step. src/help.js shows it.
//
// A step is { text, show?, code?, link? }. `**name**` in a text is a button or a
// name on the page. `show` finds its place: "Show me" goes there, and switches
// the level first when the level hides it. `then` on a topic lists what to read next.

export const GROUPS = [
  { title: "How to", topics: ["start", "draw", "run", "trouble", "share", "rhobuilder", "deploy", "trust", "levels"] },
  { title: "Help for", topics: ["child", "member", "designer", "developer", "leader"] },
];

const MANUAL = "https://github.com/rhovision-org/rhobuilder/blob/main/docs/src";

export const TOPICS = {
  start: {
    title: "Getting started",
    intro: "This page shows how an app works, as a drawing you can run. You need no account and no money, and you cannot break anything.",
    steps: [
      { text: "Choose **Two guests, one seat** from the examples.", show: "#example" },
      { text: "Press **Play**. Both guests look at the seat, both find it free, and both take it. That is the kind of mistake this page helps you find.", show: "#play" },
      { text: "Press **Make it fair**. It appears after the mistake. Now one owner decides, and only one guest gets the seat.", show: "#fair" },
      { text: "Choose **Purchase approval** and press **Start the app**. Now you answer for the people yourself.", show: "#app" },
    ],
    then: ["draw", "run", "levels"],
  },
  draw: {
    title: "Draw your own app",
    intro: "Start with the smallest thing that works: one person and one thing they change. Add the rest afterwards.",
    steps: [
      { text: "Press **Make your own**. You get an empty drawing. Undo brings the last one back.", show: "#new" },
      { text: "Press **+ Person**, then **+ Record**. A record is something the app keeps track of, like a seat or a list.", show: "#add-actor" },
      { text: "Drag from the dot on the right of the person to the record. Or click the person and use **Connect** in the details.", show: ".board-scroll" },
      { text: "Click a box to change it. For the person's connection choose **changes it**, and add a question with **+ Ask something here**.", show: "#inspector" },
      { text: "Add more when you need it: **+ Decide** picks a way by the answers, **+ Wait for all** waits for everybody, and **+ New part** does something nobody has built yet.", show: "#add-decide" },
      { text: "Look under **Already on rholo** before you make a new part. Payments, bookings and more exist already.", show: "#blocks" },
    ],
    then: ["run", "trouble", "share"],
  },
  run: {
    title: "Try the whole app",
    intro: "Under the drawing, the whole app really runs, and you play everybody in it. It stays in this page until you put it on the testnet.",
    steps: [
      { text: "Press **Start the app**. If something is missing, a list says what. Click a line to go there.", show: "#app" },
      { text: "Everybody has a card. Fill in the questions and press **Begin** for the person who starts.", show: "#app" },
      { text: "Press **Answer** on the card of whoever is asked next. The drawing lights up along the way.", show: "#app" },
      { text: "Try to say no, or to take too much, and see whether the app does what you would want.", show: "#app" },
      { text: "**Play** is something else: a quick pretend run of the drawing, which does not know what people answer.", show: "#play" },
    ],
    note: "Blocks that are already on rholo say yes to everything here. No real money moves.",
    then: ["deploy", "trouble"],
  },
  trouble: {
    title: "Look for mistakes",
    intro: "Two people doing the same thing at the same moment is where most apps go wrong.",
    steps: [
      { text: "Press **Try every order**. It looks for an order that goes wrong and plays it for you.", show: "#search" },
      { text: "Tick **Two of each person** to see what happens when there are more people.", show: "#double" },
      { text: "Open **Check**. It lists what is left to do. Click a line to go there.", show: "#tab-check" },
      { text: "Open **Tests** and write down how you will know that the app works.", show: "#tab-tests" },
    ],
    note: "A pass means the drawing is in order. It does not prove that the finished app is safe.",
    then: ["share", "rhobuilder"],
  },
  share: {
    title: "Save it and share it",
    intro: "Your drawing stays in this browser until you share it. Nobody else can see it.",
    steps: [
      { text: "**Copy link** puts the whole drawing in a link. Whoever opens it gets their own copy, so send a new link after you change something.", show: "#share" },
      { text: "**Save design.json** keeps it as a file.", show: "#save" },
      { text: "**Open** reads such a file again.", show: "#open" },
      { text: "**Add an issue** tells the people who make this page what should be better. An issue is public.", show: "#add-issue" },
    ],
    note: "Anyone with the link can read the drawing, so leave secrets out of it.",
    then: ["rhobuilder", "leader"],
  },
  rhobuilder: {
    title: "Use it with rhobuilder",
    intro: "rhobuilder is a separate program that turns a design into a project a developer can finish. The two are not connected directly: you carry the design between them as a file.",
    steps: [
      { text: "Finish the list under **Check**. It is rhobuilder's own check, so what passes here passes there.", show: "#tab-check" },
      { text: "Press **Save design.json**.", show: "#save" },
      { text: "Get rhobuilder and build its command. You need git and Rust.", code: "git clone https://github.com/rhovision-org/rhobuilder\ncd rhobuilder\ncargo build -p rhobuilder-cli" },
      { text: "Put design.json in that folder and make the project. Use your app's short name instead of my-app.", code: "./target/debug/rhobuilder design check --path design.json\n./target/debug/rhobuilder new my-app --design design.json --template full --apply" },
      { text: "If you said what a new part does, download it from the end of the **Check** tab and put it over the empty one in the project's contracts/src folder.", show: "#tab-check" },
      { text: "This shows what rhobuilder would deploy, without sending anything. It needs a test network running on your own computer.", code: "./target/debug/rhobuilder deploy plan --project my-app --network devnet" },
      { text: "To bring a rhobuilder design here, press **Open** and choose its design.json.", show: "#open" },
    ],
    note: "rhobuilder keeps your questions, decisions and time limits in the file but does not use them yet. A closer connection is planned for later.",
    more: ["rhobuilder's own quickstart", `${MANUAL}/start.md`],
    then: ["deploy", "developer"],
  },
  deploy: {
    title: "Deploy an app",
    intro: "Deploying puts your app on a network, so people can use it together, each from their own computer. From here it goes to rholo's public testnet. You need no wallet and no money.",
    steps: [
      { text: "Run the whole app here first, as every person in it. An app on the testnet cannot be changed or taken back.", show: "#app" },
      { text: "Press **Put it on the testnet**, read what it says, and press **Put it there**. Your browser gets free test money by itself. This can take a minute.", show: "#app" },
      { text: "Press **Copy the link for others** and send it. Whoever opens it uses the same app as you.", show: "#app" },
      { text: "Whoever may begin can start right away. For the other parts, ask each person to press **Copy my address** and send it to you.", show: "#app" },
      { text: "Paste the address under **Who may do what** and press **Give**, or press **I do this myself**. A part once given cannot be taken away.", show: "#app" },
      { text: "Now use it together. Each step takes some seconds, because the network has to agree. If a question asks for a person, answer with their address.", show: "#app" },
      { text: "Later you find your app under **Put on the testnet from this browser**. **Try it in this page** goes back to trying it alone." },
    ],
    list: ["Before you invite people", [
      "Anybody can read everything in the app. Leave out real names and anything private.",
      "It is for trying things out. The testnet can be wiped at any time, and the app with it.",
      "Your part belongs to this browser. If you clear its data, you lose the part.",
      "Nobody has reviewed the contracts this page writes, so never use one for anything of real value.",
      "Blocks that are already on rholo still say yes to everything. A payment in your drawing moves no money.",
    ]],
    note: "There is no way yet to put an app on a network with real money.",
    then: ["member", "leader", "rhobuilder"],
  },
  trust: {
    title: "Choose whom you trust",
    intro: "You decide whose word counts for you. A person, a bot, a group or organization, and a federation of them all count as one, and trust works the same for each.",
    steps: [
      { text: "Choose **FreeTrust: people, groups, organizations** from the examples.", show: "#example" },
      { text: "Under the drawing, choose somebody in **See it as**. You now look from their side.", show: "#trust" },
      { text: "Press **Trust** next to somebody. In Advanced and Expert, choose how much, from 0 to 4. You can change it at any time.", show: "#trust" },
      { text: "Whoever you trust brings in those they trust, a little less each time. The line at the bottom says whose word now counts.", show: "#trust-result" },
      { text: "Try the vote from the examples. The count is one vote each, whatever the ratings are. Next to it you see what those you trust chose.", show: "#example" },
      { text: "**+ Trust** adds ratings to your own drawing. The panel appears once there are people in it.", show: "#add-trust" },
    ],
    note: "What you see is one side's view. The view of a group or organization is what it decides together, not a sum of what its members think. Anyone can read the ratings.",
    then: ["draw", "leader", "levels"],
  },
  levels: {
    title: "Levels",
    intro: "A level changes how much you see. It never changes what you are allowed to do, and you can switch at any time.",
    steps: [
      { text: "**Simple** shows the drawing and the app, and is enough to try everything out.", show: "#level-switch" },
      { text: "**Advanced** adds drawing, checking, saving and sharing.", show: "#level-switch" },
      { text: "**Expert** adds versions and technical detail.", show: "#level-switch" },
    ],
    note: "A level is not a rank. Nobody has to earn one, and it has nothing to do with whom you trust.",
    then: ["child", "member", "trust"],
  },

  child: {
    title: "A child, or anyone new",
    level: "simple",
    intro: "Stay on Simple. Press anything you like: it is all pretend. Only **Put it on the testnet** is not, so ask a grown-up or a friend who knows it first.",
    steps: [
      { text: "Press **Play** and watch the little circles. Who gets the seat?", show: "#play" },
      { text: "Was that fair? If a button says **Make it fair**, press it and watch again.", show: "#fair" },
      { text: "Choose somebody you trust to check the seats. You may change your mind.", show: "#trust" },
      { text: "Choose the vote from the examples and press **Play**. Now you are asked what you want.", show: "#example" },
    ],
    then: ["start", "trust"],
  },
  member: {
    title: "A group or organization member",
    level: "simple",
    intro: "Your group or organization wants an app and sent you a link. Find out what you are agreeing to before you say yes.",
    steps: [
      { text: "Open the link and press **Play** to see who does what.", show: "#play" },
      { text: "Press **Start the app** and play your own part. Then try to cheat.", show: "#app" },
      { text: "Look at **What the app remembers**. On the testnet, anyone can read that.", show: "#app" },
      { text: "If the link opens an app on the testnet, what you do there is seen by others. To get a part, press **Copy my address** and send it to whoever put the app there.", show: "#app" },
      { text: "Tell the others what you found. You can also change your copy and send it back with **Copy link**.", show: "#share" },
    ],
    then: ["run", "trust"],
  },
  designer: {
    title: "The person who draws the app",
    level: "advanced",
    intro: "Use Advanced. You decide who does what, what the app remembers, and what happens when somebody says no.",
    steps: [
      { text: "Draw one person and one record, and run it before you add more.", show: "#new" },
      { text: "Say what happens on a refusal. Choose **only if refused** or **to undo it if called off** on a connection.", show: "#inspector" },
      { text: "Give people a time limit with **if it takes too long**, so nobody waits forever.", show: "#inspector" },
      { text: "Press **Try every order** each time you change something.", show: "#search" },
      { text: "Send the link to the people who will use it, before a developer starts.", show: "#share" },
    ],
    then: ["draw", "trouble", "share"],
  },
  developer: {
    title: "A developer",
    level: "expert",
    intro: "Use Expert to see pinned versions and kinds of connection. The drawing is a rhobuilder.design/v1 file, and everything on it becomes Rholang.",
    steps: [
      { text: "The **Rholang** tab shows the whole app as one contract, and the starting files that rhobuilder writes.", show: "#tab-code" },
      { text: "**Start the app** runs that contract on rholo's own interpreter in the page. That is not a network. **Put it on the testnet** sends the same contract to testnet.rhobot.net, signed with a test key kept in this browser.", show: "#app" },
      { text: "Records in the starting files can be changed by anyone. Keep what matters inside a new part, or add your own check.", show: "#tab-code" },
      { text: "Read the contract before others rely on it. Nobody has reviewed it.", show: "#tab-code" },
    ],
    more: ["How this page works", "https://github.com/rhovision-org/visual-rhobuilder#readme"],
    then: ["rhobuilder", "deploy"],
  },
  leader: {
    title: "A group or organization leader",
    level: "simple",
    intro: "Use the drawing to agree on how the app works before anybody builds it.",
    steps: [
      { text: "Run it in front of everybody with **Start the app**, and let each person answer for themselves.", show: "#app" },
      { text: "Send everybody the same link. A link is a copy, so say which one you are deciding on.", show: "#share" },
      { text: "Ask who disagrees and why. Change the drawing, then run it again.", show: ".board-scroll" },
      { text: "Decide together, in the way your group or organization decides. This page does not record the decision." },
      { text: "Before real use, ask a developer to review the contract and agree who puts the app on the network. That person gives out the parts, and cannot take one back.", show: "#app" },
    ],
    then: ["trust", "deploy", "member"],
  },
};
