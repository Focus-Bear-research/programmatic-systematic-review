// Field definitions for both review modules. Single source of truth: the Worker
// validates saved answers against these and serves them to the browser, so the
// option lists can never drift between the two.
//
// Option values are the exact strings the AI pipeline uses (steps/schema.py and
// scripts/adults/analyze_adults_fulltext.py in the literature-search repo) so the
// human answers compare directly against the AI columns. The AI's answers themselves
// are never sent to the browser: both jobs are blind.

export const UNSPECIFIED = "unspecified";

const YES_NO_UNCLEAR = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "unclear", label: "Unclear" },
];

export const STEP_ELIGIBILITY = "eligibility";
export const STEP_DETAIL = "detail";

// Full-text check, in two steps. Step 1 (eligibility) is asked in order and
// stops at the first answer marked `excludes`: a paper that is not about adults,
// not about autistic/ADHD people or not a digital intervention is out of scope,
// so its detail questions (step 2) are skipped.
export const FULLTEXT_FIELDS = [
  {
    key: "adults_direct_subjects",
    step: STEP_ELIGIBILITY,
    label: "Adults are the direct subjects",
    question: "Are adults (18+) the people receiving and being assessed on the intervention?",
    help: "Yes if adults (18+) receive the intervention and make up a real part of the sample. For a mixed sample (e.g. 'adolescents and adults'), answer Yes when the mean age is 18 or over. No if the participants are children or adolescents, or if the only adults are parents, carers, teachers or clinicians of a child sample (including parent-training studies). Check the ages in the Participants section before answering No, as titles and abstracts often leave them out. Unclear if the paper does not give enough to tell. Judge by who the intervention is for, not by any adult mentioned.",
    options: [
      { value: "yes", label: "Yes" },
      { value: "no", label: "No", excludes: true },
      { value: "unclear", label: "Unclear" },
    ],
  },
  {
    key: "population_neurotype",
    step: STEP_ELIGIBILITY,
    label: "Participants' neurotype",
    question: "Which participants was the intervention evaluated in?",
    options: [
      { value: "autism", label: "Autism", help: "Autistic participants only." },
      { value: "adhd", label: "ADHD", help: "ADHD participants only." },
      { value: "audhd", label: "AuDHD", help: "Participants with BOTH autism and ADHD." },
      { value: "mixed_nd", label: "Mixed neurodivergent", help: "A mix, e.g. some autistic and some ADHD, or autism/ADHD alongside other conditions." },
      { value: "not_autism_or_adhd", label: "Neither autism nor ADHD", help: "None of the participants were selected for autism or ADHD.", excludes: true },
      { value: "unclear", label: "Unclear", help: "The paper does not say." },
    ],
  },
  {
    key: "is_digital_intervention",
    step: STEP_ELIGIBILITY,
    label: "Digital intervention",
    question: "Does the study deliver a digital intervention to the participants?",
    help: "Yes if software is itself the intervention: a mobile or web app, computer program, video game, chatbot, VR or AR, or neurofeedback / biofeedback. No if the intervention is not digital (face-to-face therapy, medication, brain stimulation such as tDCS or TMS), is a person delivering therapy or coaching over video or phone (telehealth), if a digital tool is used only to measure or assess, or if no intervention is delivered at all.",
    options: [
      { value: "yes", label: "Yes" },
      { value: "no", label: "No", excludes: true },
      { value: "unclear", label: "Unclear" },
    ],
  },
  {
    key: "peer_researcher",
    step: STEP_DETAIL,
    label: "Peer researcher",
    question: "Is an autistic / ADHD / neurodivergent person part of the research or author team?",
    help: "Yes only if the paper says so (e.g. an autistic co-author, peer researcher or co-researcher). Unclear if it is hinted at but not stated.",
    options: YES_NO_UNCLEAR,
  },
  {
    key: "co_design",
    step: STEP_DETAIL,
    label: "Co-design",
    question: "Was the intervention or study co-designed with autistic / ADHD people?",
    help: "Yes if it was co-designed, co-produced or developed with participatory methods involving autistic/ADHD people, or an advisory or community group of them. Usability testing after the tool was built does not count.",
    options: YES_NO_UNCLEAR,
  },
  {
    key: "involvement_type",
    step: STEP_DETAIL,
    label: "Strongest lived-experience involvement",
    question: "What is the strongest level of lived-experience involvement in the research?",
    options: [
      { value: "peer_led", label: "Peer-led", help: "Led by neurodivergent researchers." },
      { value: "co_design_participatory", label: "Co-design / participatory", help: "Neurodivergent people helped design the intervention or study." },
      { value: "advisory_consultation", label: "Advisory / consultation", help: "An advisory group or consultation gave input, without shared design decisions." },
      { value: "none_reported", label: "None reported", help: "The paper reports no lived-experience involvement." },
      { value: "unclear", label: "Unclear" },
    ],
  },
  {
    key: "autism_support_level",
    step: STEP_DETAIL,
    label: "Autism support level",
    question: "What DSM-5 support level did the autistic participants have?",
    help: "Use the explicit DSM-5 level if stated. Choose Level 1 without an explicit level only when the paper clearly says high-functioning / no intellectual disability / living independently. If autism is present but level or severity is not reported, choose Not disclosed.",
    options: [
      { value: "level_1", label: "Level 1", help: "Requiring support." },
      { value: "level_2", label: "Level 2", help: "Requiring substantial support." },
      { value: "level_3", label: "Level 3", help: "Requiring very substantial support." },
      { value: "mixed_levels", label: "Mixed levels", help: "Participants span more than one level." },
      { value: "not_disclosed", label: "Not disclosed", help: "Autistic participants, but level or severity is not reported." },
      { value: "not_applicable_adhd_only", label: "Not applicable (ADHD only)", help: "No autistic participants." },
    ],
  },
  {
    key: "intent",
    step: STEP_DETAIL,
    label: "Intervention intent",
    question: "What is the intervention's dominant aim?",
    options: [
      { value: "normalisation", label: "Normalisation", help: "Change the person toward a neurotypical standard: masking, social skills to appear typical, emotion or face-recognition training, reducing or suppressing traits, symptom reduction as the goal." },
      { value: "skills_training", label: "Skills training (affirming)", help: "Change within the person on their own terms: self-advocacy, self-understanding or psychoeducation about their own autism/ADHD, self-regulation or planning strategies, strengths-based." },
      { value: "accommodation_support", label: "Accommodation / support", help: "External supports rather than changing the person: tools, reminders, environmental adaptation, user-controlled scaffolds." },
      { value: "cognitive_training", label: "Cognitive training", help: "Drills or games that train a cognitive ability such as attention, working memory, executive function or inhibition." },
      { value: "unclear", label: "Unclear" },
    ],
  },
  {
    key: "neuroaffirming_framing",
    step: STEP_DETAIL,
    label: "Framing",
    question: "How does the paper frame neurodivergence?",
    options: [
      { value: "affirming", label: "Affirming", help: "Difference to support; goals set with or by the person." },
      { value: "deficit_normalising", label: "Deficit / normalising", help: "Traits framed as deficits to fix; success means looking less different or closer to a neurotypical standard." },
      { value: "mixed", label: "Mixed", help: "Clear elements of both." },
      { value: "unclear", label: "Unclear" },
    ],
  },
];

// Abstract re-screen. Asked in this order; choosing a value marked `excludes`
// rules the paper out, so the remaining questions are skipped. This mirrors the
// blind-validation mode of adjudicate_ui.py that the first human screen used,
// so the two human screens are like for like.
export const ABSTRACT_FIELDS = [
  {
    key: "has_adults",
    label: "Adults are the direct subjects",
    question: "Are adults (18+) themselves the participants?",
    help: "Yes if adults receive the intervention or are assessed or interviewed. No if participants are all under 18, or the only adults are parents, carers, teachers or clinicians of a child sample. University students, employees and adult clinic patients count as adults. An age range that crosses 18 (e.g. 15 to 25) is Yes. Unspecified only if the abstract gives no ages and no age cue at all.",
    options: [
      { value: "yes", label: "Yes" },
      { value: "no", label: "No", excludes: true },
      { value: UNSPECIFIED, label: "Unspecified" },
    ],
  },
  {
    key: "study_type",
    label: "Study type",
    question: "What kind of paper is this?",
    options: [
      { value: "empirical_with_results", label: "Empirical with results", help: "A primary study reporting quantitative or mixed-methods results." },
      { value: "qualitative_only_study", label: "Qualitative only", help: "A primary study using only qualitative methods (interviews, thematic analysis), with no quantitative results." },
      { value: "case_study", label: "Case study", help: "Single-case or very small case report.", excludes: true },
      { value: "review", label: "Review", help: "Systematic, scoping or narrative review, or meta-analysis.", excludes: true },
      { value: "protocol", label: "Protocol", help: "A planned study that has not been run yet.", excludes: true },
      { value: "proposal", label: "Proposal", help: "Proposes a method, intervention or framework without a completed study.", excludes: true },
      { value: "commentary", label: "Commentary", help: "Editorial, opinion or perspective with no original data.", excludes: true },
      { value: UNSPECIFIED, label: "Unspecified" },
    ],
  },
  {
    key: "intervention_type",
    label: "Intervention type",
    question: "What intervention does the study deliver or evaluate?",
    help: "First decide whether an intervention is delivered at all. If a digital tool is used only to measure or collect data, choose Data collection only. If there is no digital tool and no intervention (surveys, interviews, prevalence studies), choose No intervention. Otherwise pick the defining approach, and fall back to the delivery medium (mobile app, web app) only when nothing more specific applies. Training delivered to parents or carers is Parent training however it is delivered.",
    options: [
      { value: "mobile_app", label: "Mobile app", help: "Smartphone or tablet app, where nothing more specific applies." },
      { value: "web_app", label: "Web app", help: "Browser-based or online program." },
      { value: "software_tool", label: "Software tool", help: "Other standalone or desktop software." },
      { value: "video_game", label: "Video game", help: "Video game, serious game or gamified training." },
      { value: "neurofeedback", label: "Neurofeedback", help: "Real-time feedback of a brain signal (EEG, fMRI)." },
      { value: "biofeedback", label: "Biofeedback", help: "Real-time feedback of a non-brain body signal (heart rate variability, breathing, skin conductance)." },
      { value: "cbt", label: "Digital CBT", help: "CBT, DBT or ACT based psychological program delivered digitally." },
      { value: "cognitive_training", label: "Cognitive training", help: "Computerised working-memory or attention training (Cogmed, n-back)." },
      { value: "mindfulness", label: "Mindfulness", help: "Mindfulness or meditation program or app." },
      { value: "chatbot", label: "Chatbot", help: "Conversational agent or virtual coach." },
      { value: "vr_ar", label: "VR / AR", help: "Immersive virtual reality or augmented reality." },
      { value: "wearable", label: "Wearable", help: "Body-worn device." },
      { value: "robotics", label: "Robotics", help: "Robot-assisted intervention." },
      { value: "aac", label: "AAC", help: "Augmentative and alternative communication: speech-generating devices, PECS, symbol apps." },
      { value: "video_modeling", label: "Video modelling", help: "Watching video demonstrations to imitate." },
      { value: "elearning", label: "E-learning", help: "Passive online course, webinar or video lecture." },
      { value: "social_skills_training", label: "Social skills training", help: "A program teaching social or communication skills." },
      { value: "telecoaching", label: "Telecoaching", help: "Remote human coaching." },
      { value: "telecounselling", label: "Telecounselling", help: "Remote therapy or counselling." },
      { value: "physical_activity", label: "Physical activity", help: "Exercise, sport or yoga program." },
      { value: "music_art_therapy", label: "Music / art therapy", help: "Music, art, dance or drama therapy." },
      { value: "parent_training", label: "Parent training", help: "Training or coaching delivered to parents or carers so they can support a child." },
      { value: "non_software_based", label: "Non-digital intervention", help: "A real intervention with no digital component: face-to-face therapy, medication, printed workbook.", excludes: true },
      { value: "data_collection_only", label: "Data collection only", help: "A digital tool used only to measure, assess, monitor or screen.", excludes: true },
      { value: "no_intervention", label: "No intervention", help: "No digital tool delivered at all: survey, interview, prevalence or observational study.", excludes: true },
      { value: UNSPECIFIED, label: "Unspecified", help: "An intervention clearly exists but the abstract does not say what it is." },
    ],
  },
  {
    key: "neurotypes",
    label: "Neurotype of the sample",
    question: "Are the studied participants autistic, ADHD, or both?",
    help: "Judge the sample itself. If ADHD or autism is only the topic and the participants are clinicians, teachers, parents or the general public, choose Neither. A diagnosed case group compared with controls still counts as that condition.",
    options: [
      { value: "adhd", label: "ADHD" },
      { value: "autistic", label: "Autistic" },
      { value: "audhd", label: "AuDHD", help: "Both ADHD and autistic." },
      { value: "neither_adhd_nor_autistic", label: "Neither", excludes: true },
      { value: UNSPECIFIED, label: "Unspecified", help: "Only if the abstract gives no indication of the population." },
    ],
  },
];

export function allowedValues(field) {
  return field.options.map((option) => option.value);
}

export function isExcludingAnswer(field, value) {
  return field.options.some((option) => option.value === value && option.excludes === true);
}

/**
 * Keeps the answers that count: fields in order, stopping after the first excluding
 * answer. `missingField` is the first unanswered field before any exclusion (or null).
 */
export function collectAnswers(fields, answers) {
  const collected = {};
  for (const field of fields) {
    const value = answers[field.key];
    if (value === undefined || value === null || value === "") {
      return { collected, missingField: field, excludedBy: null };
    }
    collected[field.key] = value;
    if (isExcludingAnswer(field, value)) return { collected, missingField: null, excludedBy: field };
  }
  return { collected, missingField: null, excludedBy: null };
}
