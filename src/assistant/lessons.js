// Only these authored texts can enter the prompt or appear as an assistant answer.
const pair = (en, bn) => ({ en, bn });

export const scenarios = {
  skin: {
    department: "dermatology",
    title: pair("Skin and hair", "ত্বক ও চুল"),
    story: pair("A fictional adult notices itchy skin. The exercise opens Dermatology.",
      "এক কাল্পনিক প্রাপ্তবয়স্কের ত্বকে চুলকানি হচ্ছে। এই অনুশীলনে চর্মরোগ বিভাগ দেখানো হবে।"),
    scope: pair("Dermatology is the specialty concerned with skin, hair and nails.",
      "চর্মরোগ বিভাগে ত্বক, চুল ও নখ নিয়ে কাজ করা হয়।"),
    example: pair("The directory groups skin specialists under Dermatology. A symptom alone does not establish a cause.",
      "ডিরেক্টরিতে ত্বক বিশেষজ্ঞদের চর্মরোগ বিভাগে রাখা হয়েছে। শুধু একটি উপসর্গ থেকে কারণ জানা যায় না।"),
  },
  joints: {
    department: "orthopedics",
    title: pair("Bones and joints", "হাড় ও জয়েন্ট"),
    story: pair("A fictional adult describes a stiff knee. This example explores Orthopedics.",
      "এক কাল্পনিক প্রাপ্তবয়স্কের হাঁটু শক্ত লাগছে। এই উদাহরণে অর্থোপেডিকস বিভাগ দেখানো হবে।"),
    scope: pair("Orthopedics focuses on the musculoskeletal system, including bones, joints and ligaments.",
      "অর্থোপেডিকস বিভাগে হাড়, জয়েন্ট ও লিগামেন্টসহ শরীরের চলাচলের সঙ্গে যুক্ত অঙ্গগুলো নিয়ে কাজ করা হয়।"),
    example: pair("A knee is a joint. This example illustrates a directory category without identifying the cause of stiffness.",
      "হাঁটু একটি জয়েন্ট। এই উদাহরণে একটি বিভাগ দেখানো হয়েছে। হাঁটু শক্ত লাগার কারণ নির্ণয় করা হয়নি।"),
  },
  nerves: {
    department: "neurology",
    title: pair("Nervous system", "স্নায়ুতন্ত্র"),
    story: pair("A fictional adult mentions occasional headaches. The exercise explores the Neurology listing.",
      "এক কাল্পনিক প্রাপ্তবয়স্কের মাঝে মাঝে মাথাব্যথা হয়। এই অনুশীলনে স্নায়ুরোগ বিভাগের তালিকা দেখানো হবে।"),
    scope: pair("Neurology is the study of the brain, spinal cord and nerves.",
      "স্নায়ুরোগ বিভাগে মস্তিষ্ক, সুষুম্নাকাণ্ড ও স্নায়ু নিয়ে কাজ করা হয়।"),
    example: pair("Headaches can have many causes. Neurology is a preset example here and does not indicate where a person needs care.",
      "মাথাব্যথার নানা কারণ থাকতে পারে। এখানে স্নায়ুরোগ বিভাগ একটি পূর্বনির্ধারিত উদাহরণ। এটি কারও চিকিৎসার নির্দেশনা নয়।"),
  },
};

export const topics = {
  clues: pair("Which details matter in this example?", "এই উদাহরণে কোন তথ্যগুলো গুরুত্বপূর্ণ?"),
  prepare: pair("What could the character ask at a visit?", "সাক্ষাতে কাল্পনিক চরিত্রটি কী জিজ্ঞাসা করতে পারে?"),
  department: pair("What does this department cover?", "এই বিভাগে কী নিয়ে কাজ করা হয়?"),
  profiles: pair("How do I compare specialist profiles?", "বিশেষজ্ঞদের প্রোফাইল কীভাবে তুলনা করব?"),
  slots: pair("How do appointment times and fees work?", "অ্যাপয়েন্টমেন্টের সময় ও ফি কীভাবে দেখব?"),
};

const clues = {
  skin: [
    pair("The character could note whether the itch affects one area or several.", "চরিত্রটি দেখতে পারে চুলকানি একটি অংশে নাকি একাধিক অংশে হচ্ছে।"),
    pair("A clinician might ask about a visible rash or changes in skin texture.", "চিকিৎসক ফুসকুড়ি বা ত্বকের গঠনের পরিবর্তন সম্পর্কে জানতে চাইতে পারেন।"),
    pair("It helps to describe how often itching returns and whether it disrupts sleep.", "কতবার চুলকানি হয় এবং ঘুমে ব্যাঘাত ঘটে কি না তা জানানো সহায়ক।"),
  ],
  joints: [
    pair("The character could describe which movements feel restricted.", "কোন নড়াচড়ায় অসুবিধা হয় চরিত্রটি তা বর্ণনা করতে পারে।"),
    pair("A clinician might ask whether stiffness followed an injury or appeared gradually.", "আঘাতের পর নাকি ধীরে ধীরে হাঁটু শক্ত হয়েছে তা চিকিৎসক জানতে চাইতে পারেন।"),
    pair("Swelling and changes in the ability to walk are useful details to mention.", "ফোলা এবং হাঁটতে পারার পরিবর্তন সম্পর্কে জানানো সহায়ক।"),
  ],
  nerves: [
    pair("The character could describe when each headache started and how long it lasted.", "প্রতিবার মাথাব্যথা কখন শুরু হয়েছে ও কতক্ষণ ছিল তা চরিত্রটি বলতে পারে।"),
    pair("A clinician might ask about changes in the frequency or intensity of headaches.", "মাথাব্যথার তীব্রতা বা কত ঘন ঘন হচ্ছে তার পরিবর্তন সম্পর্কে চিকিৎসক জানতে চাইতে পারেন।"),
    pair("The story does not establish a cause. Other symptoms and timing give a clinician more context.", "গল্প থেকে কারণ জানা যায় না। অন্য উপসর্গ ও সময় সম্পর্কে জানলে চিকিৎসক আরও তথ্য পান।"),
  ],
};

const cards = {
  prepare: [
    pair("The character could describe when the change started and ask what a clinician would need to know.",
      "চরিত্রটি কখন পরিবর্তন শুরু হয়েছে তা জানিয়ে চিকিৎসকের আর কী তথ্য দরকার তা জিজ্ঞাসা করতে পারে।"),
    pair("They could ask what changes would call for urgent help. This exercise cannot decide urgency.",
      "কোন পরিবর্তনে জরুরি সাহায্য লাগবে তা জিজ্ঞাসা করা যায়। এই অনুশীলন জরুরি অবস্থা নির্ধারণ করে না।"),
    pair("They could ask which department fits the situation and how to arrange follow-up.",
      "কোন বিভাগ উপযুক্ত এবং পরে কীভাবে যোগাযোগ করতে হবে তা জিজ্ঞাসা করা যায়।"),
  ],
  profiles: [
    pair("Demo profiles list sample qualifications and clinic details. Approval does not verify a medical licence.",
        "ডেমো প্রোফাইলে নমুনা যোগ্যতা ও ক্লিনিকের তথ্য আছে। অনুমোদন চিকিৎসার লাইসেন্স যাচাই করে না।"),
    pair("A rating comes from reviews linked to completed visits. A missing rating is not a score of zero.",
      "সম্পন্ন সাক্ষাতের পর দেওয়া পর্যালোচনা থেকে রেটিং আসে। রেটিং না থাকা মানে শূন্য নয়।"),
    pair("Open a profile to compare experience, location and available consultation modes.",
      "অভিজ্ঞতা, অবস্থান ও পরামর্শের ধরন তুলনা করতে প্রোফাইল খুলুন।"),
  ],
  slots: [
    pair("ClinicHop displays appointment times in Dhaka time. A time shown now can be taken before booking.",
      "ক্লিনিকহপে ঢাকার সময় দেখানো হয়। বুকিংয়ের আগে অন্য কেউ সময়টি নিয়ে নিতে পারেন।"),
    pair("A starting fee is the lowest matching slot fee. Each slot shows its own price in BDT.",
      "শুরুর ফি হলো মিলে যাওয়া স্লটগুলোর মধ্যে সর্বনিম্ন ফি। প্রতিটি স্লটের নিজস্ব ফি টাকায় দেখানো হয়।"),
    pair("The profile lists online and in-person options when the specialist has published available times.",
      "বিশেষজ্ঞ সময় প্রকাশ করলে প্রোফাইলে উপলব্ধ অনলাইন ও সরাসরি সাক্ষাতের স্লট দেখা যায়।"),
  ],
};

export function lesson(scenario, topic, locale) {
  const item = scenarios[scenario];
  const choices = topic === "clues" ? clues[scenario] : topic === "department" ? [item.example,
    pair("The department link opens a filtered directory of verified specialists.",
      "বিভাগের লিংক খুললে যাচাইকৃত বিশেষজ্ঞদের নির্দিষ্ট তালিকা দেখা যায়।"),
    pair("This example teaches navigation. A qualified professional can address real health questions.",
      "এই উদাহরণটি ডিরেক্টরি ব্যবহার শেখায়। বাস্তব স্বাস্থ্যসমস্যা নিয়ে যোগ্য চিকিৎসকের সঙ্গে কথা বলুন।"),
  ] : cards[topic];
  return { scenario: item.story[locale], question: topics[topic][locale],
    choices: choices.map(choice => choice[locale]), intro: topic === "department" ? item.scope[locale] : "" };
}
