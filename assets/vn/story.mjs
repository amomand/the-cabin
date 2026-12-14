// Nika's last visit in No Further. How much of the welcome she accepts
// changes what she sees and what stays with her, never the message Elli gets.
export const start = { id: "title", hold: 0, clarity: 0 };

export function turn(state, choice) {
  if (choice.to === "title") return start;
  return {
    ...state,
    ...choice.remember,
    id: choice.to,
    hold: state.hold + (choice.hold ?? 0),
    clarity: state.clarity + (choice.clarity ?? 0)
  };
}

function page(heading, print, paragraphs, ...choices) {
  return { heading, print, paragraphs, choices };
}

export function read({ id, road, door, room, hold, clarity }) {
  const seated = room === "sit";
  const reflection = seated ? "occupied" : room === "book" ? "open" : "glass";
  const welcome = { sit: "acceptance", book: "room", list: "checked", border: "border" };
  const window = { label: "Go to the window.", to: "glass_1" };
  const outside = { label: "Go outside.", to: "after_1" };

  switch (id) {
    case "title":
      return page("No Further", "road", [
        "“Not in November,” Jukka said. “Not past the lake road. Not during still days, Nika.”"
      ], { label: "Begin", to: "road_1" });

    case "road_1":
      return page("The Lake Road", "car", [
        "For three years you’ve been meaning to do something about the rattle in the passenger door. A kilometre short of the cabin it stops of its own accord. By the time you draw up beside the wood store you can’t hear the engine either.",
        "You put a hand to the vent. The fan’s blowing warm air up your sleeve.",
        "The door of Elli’s cabin is open a little way."
      ],
      { label: "Get out.", to: "road_out", clarity: 1 },
      { label: "Give it another minute.", to: "road_watch", clarity: 2 },
      { label: "Write to Elli.", to: "road_phone", clarity: 1, remember: { road: "phone" } });

    case "road_out":
      return page("The Lake Road", "car", [
        "The crust gives under your first step with a crack loud enough to make you catch hold of the car door. You stand there with one foot still in the car, your eyes watering in the cold."
      ], { label: "Walk up to the cabin.", to: "door_1" });

    case "road_watch":
      return page("The Lake Road", "car", [
        "At 12.32 a load of snow comes down off a spruce beside the cabin. You wait for the branch to lift.",
        "At 12.35 you give up and turn the engine off."
      ], { label: "Get out and go to the door.", to: "door_1" });

    case "road_phone":
      return page("The Lake Road", "car", [
        "“Going up now,” you type. It’ll be early in New York. Even if you could get a signal here you’d be waking her to tell her you were going to have another look at the camera.",
        "You put the phone away with the message still on it."
      ], { label: "Get out and go to the door.", to: "door_1" });

    case "door_1":
      return page("The Door", "door", [
        "You rather wish now you’d let Elli pay for a new lock. There was nothing wrong with this one once you’d taken a little off the bottom of the door.",
        "You had a good pull at it before you put the key back under the north log. Twice, in fact.",
        "Through the gap you can smell coffee."
      ],
      { label: "Push the door open.", to: "door_push", hold: 1 },
      { label: "Go round and check the camera first.", to: "door_wall", clarity: 3, remember: { door: "camera" } },
      { label: "Call out.", to: "door_call", hold: 3, remember: { door: "voice" } });

    case "door_push":
      return page("The Door", "door", [
        "It opens at a touch. The warmth comes out over your boots and well up your legs. Somebody’s stacked the birch too close to the stove again. You’d know that smell anywhere."
      ], { label: "Go in.", to: "room_1" });

    case "door_wall":
      return page("The Door", "camera", [
        "The little green light is on under the north eave. From here you can see every mark you’ve made coming round the wall, right back to the step.",
        "You go back by the same route, putting your boots in the holes."
      ], { label: "Open the door and go in.", to: "room_1" });

    case "door_call":
      return page("The Door", "door", [
        "“It’s Nika.”",
        "You’ve said it often enough at this door to know how long it takes Elli’s grandmother to get out of her chair and come through.",
        "You give her about that long."
      ], { label: "Open the door and go in.", to: "room_1" });

    case "room_1":
      return page("The Room", "room", [
        "The fire’s well down. There’s a little flame now and then where the logs have fallen in on one another. The kettle’s on and somebody’s laid a place for you by the window.",
        "The chairs are drawn up round the stove. The bentwood one’s turned out just far enough for you to sit down without having to shift it.",
        "You’ve been up since half past six."
      ],
      { label: "Sit down for a minute.", to: "room_sit", hold: 4, remember: { room: "sit" } },
      { label: "Take stock aloud.", to: "room_list", clarity: 3, remember: { room: "list" } },
      { label: "Have a look at the green book.", to: "room_book", clarity: 2, hold: 1, remember: { room: "book" } },
      { label: "Feel how far the heat comes.", to: "room_border", clarity: 4, remember: { room: "border" } });

    case "room_sit":
      return page("The Room", "acceptance", [
        "Elli used to get both feet up on the seat with her and pull her jumper down over her knees. You can still see the two great bags in the front of it when she stood up.",
        "By the time it occurs to you that you might take your boots off, you’ve got one lace undone."
      ], { label: "Do it up and go to the window.", to: "glass_1" });

    case "room_list":
      return page("The Room", "checked", [
        "“One plate. Knife and fork. Kettle.”",
        "You get as far as the empty hook by the stove before you have to stop. You took the pieces of Elli’s blue mug home in a paper bag. A little bit of the rim came through the bottom of it and cut your palm."
      ], window);

    case "room_book":
      return page("The Room", "shelf", [
        "Last time you were here you found it lying open, face down. You shut it without looking at the page.",
        "There’s room for a fingernail between the green spine and the book beside it. You run yours down the gap. The cloth’s worn through at the foot of the spine."
      ], window);

    case "room_border":
      return page("The Room", "border", [
        "Half a metre out from the stove you can have the first two fingers of your hand quite warm and the other two so cold they ache.",
        "You turn your hand over. It takes a little while for the feeling to come back into your little finger."
      ], window);

    case "glass_1":
      return page("The Glass", reflection, [
        "You have to get quite close to the glass to see out past the reflection of the room."
      ], { label: "Look closer.", to: "glass_look" });

    case "glass_look": {
      const detail = seated
        ? "You’re still in the chair. You’ve got as far as putting your hands on your knees to get up."
        : "You could take six paces from here to the far wall. In the glass there’s a good deal of floor beyond the last of the chairs, and a lamp burning some way off.";
      const lines = [detail];
      if (room === "book") lines.push("On the shelf the green book lies open.");
      return page("The Glass", reflection, lines, { label: "Turn round.", to: "refuse_1" });
    }

    case "refuse_1": {
      const lines = [];
      if (door === "voice") lines.push("“It’s Nika,” you said at the door. As if anybody else ever came up here.");
      lines.push(seated
        ? "It would be a pity to go just as the kettle’s coming to the boil. You could have your coffee here and still be back in time to help Jukka shut the shop."
        : "The kettle’s beginning to sing. You find yourself working out how long you could sit here and still get back in time to help Jukka shut the shop.");
      lines.push("You’ve got your hand in the cupboard for a second plate before you remember where Elli is.");
      return page("The Room", welcome[room], lines,
        { label: "Say no.", to: "refuse_no" },
        seated ? { label: "Straighten the chair first.", to: "refuse_stand" }
               : { label: "Get as far as the door first.", to: "refuse_back" });
    }

    case "refuse_no":
      return page("The Room", "refusal", [
        "“No.”",
        "The fire goes down." + (room === "border"
          ? " The cold comes across your hand again, a finger at a time, though you’re standing quite still."
          : " By the time you’ve got your hand on the door frame you can see your breath."),
        "From the stove comes the small tick of the kettle cooling."
      ], outside);

    case "refuse_back":
      return page("The Room", "refusal", [
        "You go backwards until your heel catches on the sill. There you have to turn a little to get your balance.",
        "“No,” you say, and the fire goes down.",
        "The draught against the backs of your legs is warmer than the air coming out of the room."
      ], outside);

    case "refuse_stand":
      return page("The Room", "refusal", [
        "You take hold of the back with one hand. You mean to push the chair in. Instead you’re coming round the side of it to sit down.",
        "“No.”",
        "The fire goes down. You’re left standing with your hand on the chair, which hasn’t moved an inch."
      ], outside);

    case "after_1": {
      const lines = [
        "You have to go round for the key. It’s in its square of black plastic under the north log, just where you put it.",
        "This time you lock the door and pull at it till the handle hurts your fingers."
      ];
      if (door === "camera") lines.push("Going back to put the key away you keep to the same set of footprints beneath the camera.");
      else lines.push("You wrap the key up again and put it back.");
      lines.push("The car starts at the second attempt. Halfway down the track the passenger door starts to rattle.");
      return page("After", "shut", lines, { label: "Drive home.", to: "coda_1" });
    }

    case "coda_1":
      return page("Midnight", "kitchen", [
        "At your kitchen table you work out what time it is in New York, although you know perfectly well what time it is in New York.",
        road === "phone"
          ? "“Going up now.” You clear the words off the screen one letter at a time."
          : "On the back of a till receipt you’ve written “It wanted me to leave” and underneath it, “It wanted me to come back”. You’ve crossed them both out.",
        "In twenty years you’ve never once asked Elli to come home."
      ], { label: "Ring her.", to: "coda_2" });

    case "coda_2":
      return page("Midnight", "frost", [
        "For the first few words of the recorded message you think she’s answered.",
        "“Elli. It’s me. You need to come home. Something’s wrong with the cabin. I don’t know what. Don’t go up on your own. Wait. It’s…”",
        clarity >= 6
          ? "A stem of frost has grown up the kitchen window. You catch yourself counting the branches on it."
          : hold >= 6
            ? "What you very nearly tell her is how nice it was to sit down."
            : "In the bottom corner of the window, just above the sink, a little frond of frost is coming up the glass.",
        "“It’s lying out there.”"
      ], { label: "End the call.", to: "coda_3" });

    case "coda_3":
      return page("Midnight", "snow", [
        "When you put the kitchen light out you can see it’s snowing. There’s a good inch of it on the roof of the car.",
        "You turn the sound up as far as it’ll go and take the phone to bed."
      ], { label: "Finish", to: "end" });

    case "end":
      return page("No Further", "snow", [], { label: "Begin again", to: "title" });
  }
}
