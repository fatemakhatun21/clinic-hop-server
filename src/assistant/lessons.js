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
  department: pair("What does this department cover?", "এই বিভাগে কী নিয়ে কাজ করা হয়?"),
  profiles: pair("How do I compare specialist profiles?", "বিশেষজ্ঞদের প্রোফাইল কীভাবে তুলনা করব?"),
  slots: pair("How do appointment times and fees work?", "অ্যাপয়েন্টমেন্টের সময় ও ফি কীভাবে দেখব?"),
};

const cards = {
  profiles: [
    pair("Each profile lists the specialist’s approved qualifications and clinic details.",
      "প্রতিটি প্রোফাইলে বিশেষজ্ঞের অনুমোদিত যোগ্যতা ও ক্লিনিকের তথ্য দেখানো হয়।"),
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
  const choices = topic === "department" ? [item.example,
    pair("The department link opens a filtered directory of verified specialists.",
      "বিভাগের লিংক খুললে যাচাইকৃত বিশেষজ্ঞদের নির্দিষ্ট তালিকা দেখা যায়।"),
    pair("This example teaches navigation. A qualified professional can address real health questions.",
      "এই উদাহরণটি ডিরেক্টরি ব্যবহার শেখায়। বাস্তব স্বাস্থ্যসমস্যা নিয়ে যোগ্য চিকিৎসকের সঙ্গে কথা বলুন।"),
  ] : cards[topic];
  return { scenario: item.story[locale], question: topics[topic][locale],
    choices: choices.map(choice => choice[locale]), intro: topic === "department" ? item.scope[locale] : "" };
}
