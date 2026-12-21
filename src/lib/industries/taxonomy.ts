export type IndustryId =
  | "healthcare"
  | "real_estate"
  | "education"
  | "ecommerce_d2c"
  | "hospitality"
  | "financial_services"
  | "automotive"
  | "professional_services"
  | "fitness_wellness"
  | "general_services";

export interface IndustryTarget {
  industry: string;
  industryId: IndustryId;
  count: number;
  subSectorHint?: string | null;
}

export interface IndustryPlaybook {
  id: IndustryId;
  canonicalLabel: string;
  searchLabel: string;
  defaultRoles: string[];
  matchPattern: RegExp;
  subSectorPattern?: RegExp;
  commonSubpaths: Array<{ path: string; pageType: "contact" | "faq" | "about" | "team" | "policy" | "products" }>;
  enquiryPatterns: Array<[RegExp, string]>;
  potentialChallenges: string[];
  potentialUseCases: string[];
  salesAngle: string;
  valueOutcomes: string[];
  ctaExample: string;
  complianceNote: string | null;
  defaultSearchQueries: (geography: string, subSector?: string | null) => string[];
}

export const DEFAULT_MULTI_INDUSTRY_PORTFOLIO: readonly IndustryId[] = Object.freeze([
  "healthcare",
  "real_estate",
  "education",
  "hospitality",
  "professional_services",
]);

export const INDUSTRY_PLAYBOOKS: Readonly<Record<IndustryId, IndustryPlaybook>> = Object.freeze({
  healthcare: {
    id: "healthcare",
    canonicalLabel: "Healthcare",
    searchLabel: "hospitals clinics diagnostic centres",
    defaultRoles: [
      "Founder",
      "Co-founder",
      "CEO",
      "Managing Director",
      "Medical Director",
      "Head of Operations",
      "Head of Customer Experience",
    ],
    matchPattern:
      /\b(?:health\s*care|hospital|clinic|dental|dentist|diagnostic|pathology|lab(?:oratory)?|medical\s+centre|medical\s+center|polyclinic|eye\s+care|skin\s+clinic|dermatolog|fertility|ivf|physiotherap|nursing\s+home)\b/i,
    commonSubpaths: [
      { path: "/appointments", pageType: "contact" },
      { path: "/book-appointment", pageType: "contact" },
      { path: "/departments", pageType: "products" },
      { path: "/doctors", pageType: "team" },
      { path: "/services", pageType: "products" },
      { path: "/contact-us", pageType: "contact" },
      { path: "/about-us", pageType: "about" },
    ],
    enquiryPatterns: [
      [/book\s+(?:an?\s+)?appointment|schedule\s+(?:a\s+)?(?:visit|consultation)/i, "Appointment booking workflow"],
      [/opd|clinic\s+timings|visiting\s+hours|24x7|24\/7|emergency/i, "Timings / service availability enquiries"],
      [/health\s+package|diagnostic|blood\s+test|home\s+collection|scan|mri|ct\s+scan/i, "Diagnostic / package enquiries"],
      [/find\s+a\s+doctor|specialit(?:y|ies)|departments/i, "Department / specialist routing"],
    ],
    potentialChallenges: [
      "High volume of routine calls and messages about clinic timings, doctor availability, and department services",
      "Manual handling of appointment enquiry intake and rescheduling follow-ups across front-desk teams",
      "Inconsistent responses across multi-location branches or after-hours patient enquiries",
    ],
    potentialUseCases: [
      "Handling routine service, timing, and branch-availability enquiries with appropriate privacy safeguards",
      "Capturing initial appointment-enquiry intent and routing prospective patients to the right department or desk",
      "Consistent non-clinical follow-up communication for confirmed enquiries without replacing medical staff",
    ],
    salesAngle:
      "Reduce repetitive front-desk enquiry load while keeping response times fast for routine appointment, timing, and service questions — strictly non-clinical with appropriate privacy safeguards.",
    valueOutcomes: [
      "Front-desk staff spend less time repeating hours, location, and department information",
      "Prospective patients get prompt answers to non-clinical questions even outside desk hours",
      "Enquiries arrive with clear intent and context so coordinators can confirm appointments faster",
    ],
    ctaExample:
      "Would it be useful if I shared a brief, privacy-safe example of how we structure non-clinical service and appointment-enquiry flows for clinics?",
    complianceNote:
      "HEALTHCARE SAFEGUARD: NEVER imply medical diagnosis, triage, clinical advice, or HIPAA/healthcare certification. Frame strictly around non-clinical service, timing, location, and appointment-enquiry routing with appropriate privacy safeguards.",
    defaultSearchQueries: (geo, sub) => [
      `${geo} ${sub || "private hospitals and multispeciality clinics"} official website appointment contact`,
      `${geo} ${sub || "dental clinics diagnostic centres healthcare group"} official website services`,
    ],
  },

  real_estate: {
    id: "real_estate",
    canonicalLabel: "Real Estate",
    searchLabel: "property developers real estate agencies brokers",
    defaultRoles: [
      "Founder",
      "Co-founder",
      "Managing Director",
      "CEO",
      "Head of Sales",
      "Head of Operations",
      "Head of Marketing",
    ],
    matchPattern:
      /\b(?:real\s+estate|propert(?:y|ies)|developer|builder|realtor|broker(?:age)?|housing|residential|commercial\s+space|villa|apartment|plot|township|property\s+management|realty)\b/i,
    commonSubpaths: [
      { path: "/projects", pageType: "products" },
      { path: "/properties", pageType: "products" },
      { path: "/about-us", pageType: "about" },
      { path: "/leadership", pageType: "team" },
      { path: "/contact-us", pageType: "contact" },
      { path: "/contact", pageType: "contact" },
    ],
    enquiryPatterns: [
      [/site\s+visit|schedule\s+(?:a\s+)?visit|book\s+a\s+visit/i, "Site visit scheduling workflow"],
      [/enquire\s+now|request\s+(?:a\s+)?(?:call\s*back|brochure)|download\s+brochure/i, "Property enquiry / brochure intake"],
      [/rera|bhk|sq\.?\s*ft|floor\s+plan|possession|ongoing\s+projects/i, "Active project / inventory Q&A"],
      [/property\s+management|tenant|lease|rental/i, "Property management / leasing enquiries"],
    ],
    potentialChallenges: [
      "Delayed first response on incoming property enquiries across web forms, calls, and messaging",
      "Sales teams spending hours filtering unqualified inquiries before booking serious site visits",
      "Repeating the same project location, configuration, possession, and brochure details manually",
    ],
    potentialUseCases: [
      "Instant qualification of incoming property enquiries by budget range, location preference, and timeline",
      "Answering repetitive project, configuration, and availability questions from verified company details",
      "Capturing site-visit preferences and keeping returning buyer context intact for sales advisors",
    ],
    salesAngle:
      "Qualify inbound property enquiries faster and help your sales team spend their time with high-intent buyers ready to schedule site visits.",
    valueOutcomes: [
      "Prospects asking about projects or availability receive accurate, immediate answers instead of waiting for a callback",
      "Sales advisors inherit structured buyer preferences and conversation history before picking up the call",
      "Fewer missed leads when enquiries arrive evenings or weekends",
    ],
    ctaExample:
      "Open to a 10-minute look at how a qualification and site-visit enquiry flow could work for one of your active projects?",
    complianceNote: null,
    defaultSearchQueries: (geo, sub) => [
      `${geo} ${sub || "real estate developers property builders"} official website projects contact`,
      `${geo} ${sub || "real estate agency brokerage property management"} official website contact`,
    ],
  },

  education: {
    id: "education",
    canonicalLabel: "Education & Training",
    searchLabel: "universities colleges coaching institutes training centres",
    defaultRoles: [
      "Founder",
      "Co-founder",
      "Director",
      "Managing Director",
      "CEO",
      "Principal",
      "Dean",
      "Head of Admissions",
      "Head of Operations",
    ],
    matchPattern:
      /\b(?:education|universit(?:y|ies)|college|school|coaching|institute|academy|training\s+cent(?:re|er)|edtech|admission|exam\s+prep|tuition|bootcamp|certification|ielts|jee|neet|upsc|mba\s+prep)\b/i,
    commonSubpaths: [
      { path: "/admissions", pageType: "contact" },
      { path: "/courses", pageType: "products" },
      { path: "/programs", pageType: "products" },
      { path: "/about-us", pageType: "about" },
      { path: "/faculty", pageType: "team" },
      { path: "/contact-us", pageType: "contact" },
    ],
    enquiryPatterns: [
      [/admission|apply\s+now|enrol(?:l|ment)?|batch(?:es)?\s+starting/i, "Admissions / batch enquiry workflow"],
      [/counsell?ing|book\s+(?:a\s+)?(?:demo|free)\s+class|speak\s+to\s+(?:a\s+)?counsellor/i, "Counselling / demo class requests"],
      [/courses?|programs?|syllabus|curriculum|fee\s+structure|scholarship/i, "Course & fee Q&A volume"],
      [/campus|cent(?:re|er)s|branches/i, "Multi-centre student enquiry routing"],
    ],
    potentialChallenges: [
      "Seasonal spikes in admissions, batch-timing, eligibility, and fee enquiries overwhelming counsellors",
      "Prospective students going cold when follow-ups slip during peak intake cycles",
      "Counsellors repeating core program information instead of advising high-intent applicants",
    ],
    potentialUseCases: [
      "Handling repetitive course, batch, eligibility, and admissions enquiries from verified institution info",
      "Routing counselling and demo-class requests with the student's prior questions remembered",
      "Structured follow-up readiness so prospective students receive consistent answers across the decision cycle",
    ],
    salesAngle:
      "Keep admissions and counselling teams focused on converting serious applicants instead of answering the same course, batch, and timing questions repeatedly.",
    valueOutcomes: [
      "Prospective students and parents receive clear, accurate program details quickly during peak admissions",
      "Counsellors step into conversations with the applicant's goals and previous context already captured",
      "Consistent follow-through without losing track of multi-week admissions enquiries",
    ],
    ctaExample:
      "Would it help to walk through a 10-minute admissions-enquiry flow built around your current programs and counselling process?",
    complianceNote: null,
    defaultSearchQueries: (geo, sub) => [
      `${geo} ${sub || "coaching institutes training centres"} official website admissions courses contact`,
      `${geo} ${sub || "private colleges universities academies"} official website admissions contact`,
    ],
  },

  hospitality: {
    id: "hospitality",
    canonicalLabel: "Hospitality & Travel",
    searchLabel: "hotels resorts travel companies",
    defaultRoles: [
      "Founder",
      "Managing Director",
      "General Manager",
      "CEO",
      "Head of Operations",
      "Head of Sales",
      "Head of Guest Experience",
    ],
    matchPattern:
      /\b(?:hotel|resort|hospitality|travel|tour\s+operator|boutique\s+stay|homestay|lodge|villa\s+stay|heritage\s+stay|destination|wedding\s+venue|banquet)\b/i,
    commonSubpaths: [
      { path: "/rooms", pageType: "products" },
      { path: "/suites", pageType: "products" },
      { path: "/packages", pageType: "products" },
      { path: "/reservations", pageType: "contact" },
      { path: "/booking", pageType: "contact" },
      { path: "/about-us", pageType: "about" },
      { path: "/contact-us", pageType: "contact" },
    ],
    enquiryPatterns: [
      [/book\s+now|check\s+availability|reservation|tariffs?|rooms?\s+&\s+suites/i, "Room booking / availability enquiries"],
      [/banquet|wedding|conference|event\s+venue|corporate\s+retreat/i, "Event / group booking enquiries"],
      [/check[- ]?in|check[- ]?out|airport\s+transfer|spa|dining|amenities/i, "Guest amenities & policy Q&A"],
      [/tour\s+package|itinerary|custom\s+trip/i, "Travel package customization enquiries"],
    ],
    potentialChallenges: [
      "Direct booking and group/event enquiries waiting for manual desk replies — risking loss to OTAs or competitors",
      "Front desk teams repeatedly answering check-in, amenities, dining, transfer, and policy questions",
      "Fragmented context when guests ask follow-up questions before finalizing a reservation",
    ],
    potentialUseCases: [
      "Answering room, amenity, policy, and location questions promptly from verified property details",
      "Qualifying direct booking, event, or itinerary enquiries (dates, guest count, preferences) for reservation teams",
      "Keeping guest context across repeat pre-arrival and reservation follow-up messages",
    ],
    salesAngle:
      "Respond to direct booking, event, and guest-service enquiries promptly so reservation staff close more direct stays without repeating routine property details.",
    valueOutcomes: [
      "Travelers comparing properties get fast, accurate answers on rooms, inclusions, and policies",
      "Reservation teams receive pre-qualified dates, guest counts, and preferences before quoting",
      "More consistent pre-arrival communication across shifts and peak weekends",
    ],
    ctaExample:
      "Would a quick 10-minute walkthrough showing a direct booking and guest-enquiry flow for your property be worth a look?",
    complianceNote: null,
    defaultSearchQueries: (geo, sub) => [
      `${geo} ${sub || "hotels and boutique resorts"} official website rooms reservations contact`,
      `${geo} ${sub || "travel companies tour operators"} official website packages contact`,
    ],
  },

  financial_services: {
    id: "financial_services",
    canonicalLabel: "Financial Services",
    searchLabel: "insurance agencies financial consultancies wealth advisors",
    defaultRoles: [
      "Founder",
      "Co-founder",
      "Managing Director",
      "CEO",
      "Partner",
      "Head of Sales",
      "Head of Operations",
    ],
    matchPattern:
      /\b(?:financial|finance|insurance|wealth\s+management|mutual\s+fund|investment\s+advis|loan|mortgage|nbfc|tax\s+consult|fintech|broking|advisory)\b/i,
    commonSubpaths: [
      { path: "/services", pageType: "products" },
      { path: "/solutions", pageType: "products" },
      { path: "/about-us", pageType: "about" },
      { path: "/team", pageType: "team" },
      { path: "/contact-us", pageType: "contact" },
    ],
    enquiryPatterns: [
      [/get\s+a?\s*quote|free\s+consultation|speak\s+(?:to|with)\s+an?\s+advisor/i, "Consultation / quote intake"],
      [/policy|claim|renewal|coverage|eligibility/i, "Policy, renewal & eligibility Q&A"],
    ],
    potentialChallenges: [
      "Prospective clients waiting for answers on service scope, eligibility criteria, or consultation steps",
      "Advisors spending time qualifying basic enquiries before discovering fit",
      "Repetitive questions on document checklists, renewals, or onboarding steps",
    ],
    potentialUseCases: [
      "Handling general service, process, and document-checklist enquiries from approved business information",
      "Capturing prospective client needs and scheduling advisor follow-ups with conversation history",
    ],
    salesAngle:
      "Streamline inbound advisory and policy enquiries so qualified prospects reach your advisors with clear context — without giving automated financial advice.",
    valueOutcomes: [
      "Faster responses to routine process, eligibility, and onboarding questions",
      "Advisors focus calls on serious prospects whose goals are already captured",
    ],
    ctaExample:
      "Open to a brief 10-minute walkthrough of a compliant enquiry-intake and routing flow for your advisory team?",
    complianceNote:
      "FINANCIAL SAFEGUARD: Never imply automated investment, tax, or underwriting advice or guaranteed returns. Keep positioning focused on general service/process enquiries and intake routing.",
    defaultSearchQueries: (geo, sub) => [
      `${geo} ${sub || "financial consultancy wealth advisory firms"} official website services contact`,
      `${geo} ${sub || "insurance agency advisory brokerage"} official website contact`,
    ],
  },

  automotive: {
    id: "automotive",
    canonicalLabel: "Automotive",
    searchLabel: "car dealerships automobile service centres",
    defaultRoles: [
      "Managing Director",
      "Dealer Principal",
      "Founder",
      "CEO",
      "General Manager",
      "Head of Sales",
      "Service Head",
    ],
    matchPattern:
      /\b(?:automotive|automobile|car\s+dealer|dealership|showroom|service\s+cent(?:re|er)|ev\s+dealer|bike\s+dealer|two[- ]wheeler|auto\s+care|detailing|garage)\b/i,
    commonSubpaths: [
      { path: "/models", pageType: "products" },
      { path: "/services", pageType: "products" },
      { path: "/book-service", pageType: "contact" },
      { path: "/test-drive", pageType: "contact" },
      { path: "/contact-us", pageType: "contact" },
      { path: "/about-us", pageType: "about" },
    ],
    enquiryPatterns: [
      [/test\s+drive|book\s+(?:a\s+)?service|service\s+appointment/i, "Test-drive / service slot requests"],
      [/on[- ]?road\s+price|emi|exchange|finance|insurance\s+renewal/i, "Pricing, finance & exchange enquiries"],
      [/showroom|workshop|branches/i, "Multi-branch routing"],
    ],
    potentialChallenges: [
      "Delayed replies to test-drive, on-road pricing, and service-booking enquiries",
      "Showroom and workshop desks repeatedly answering hours, branch, and package questions",
    ],
    potentialUseCases: [
      "Capturing model/service intent, preferred branch, and timing for test-drive and service enquiries",
      "Handling repetitive showroom timings, service package, and document-checklist questions",
    ],
    salesAngle:
      "Turn incoming test-drive, quote, and service enquiries into structured showroom and workshop bookings faster.",
    valueOutcomes: [
      "Prospective buyers and service customers get fast responses instead of hitting busy desk lines",
      "Sales and service advisors receive clear model, branch, and timing context",
    ],
    ctaExample:
      "Worth 10 minutes to see how a test-drive and service-enquiry flow could reduce desk bottlenecks?",
    complianceNote: null,
    defaultSearchQueries: (geo, sub) => [
      `${geo} ${sub || "car dealerships automotive showroom group"} official website contact service`,
      `${geo} ${sub || "automobile service centre car care detailing"} official website booking contact`,
    ],
  },

  professional_services: {
    id: "professional_services",
    canonicalLabel: "Professional Services",
    searchLabel: "law firms accounting firms consulting agencies",
    defaultRoles: [
      "Managing Partner",
      "Partner",
      "Founder",
      "Co-founder",
      "CEO",
      "Managing Director",
      "Head of Operations",
      "Head of Business Development",
    ],
    matchPattern:
      /\b(?:law\s+firm|legal|attorney|advocate|chartered\s+accountant|accounting|audit|cpa|consulting|consultancy|advisory|marketing\s+agency|digital\s+agency|recruitment|hr\s+consult|architecture|interior\s+design)\b/i,
    commonSubpaths: [
      { path: "/practice-areas", pageType: "products" },
      { path: "/services", pageType: "products" },
      { path: "/partners", pageType: "team" },
      { path: "/team", pageType: "team" },
      { path: "/about-us", pageType: "about" },
      { path: "/contact-us", pageType: "contact" },
    ],
    enquiryPatterns: [
      [/consultation|schedule\s+a?\s*call|get\s+in\s+touch|request\s+proposal|enquiry/i, "Consultation / matter intake"],
      [/practice\s+areas?|service\s+lines?|industries\s+served/i, "Multi-practice enquiry routing"],
      [/offices|locations/i, "Multi-office routing"],
    ],
    potentialChallenges: [
      "Partners and senior consultants fielding unqualified or incomplete initial enquiries",
      "Slow turnaround on basic questions about service scope, offices, and consultation steps",
      "Enquiry context lost between initial contact form, email, and partner handoff",
    ],
    potentialUseCases: [
      "Structured intake for prospective client enquiries (matter/project type, urgency, preferred office)",
      "Answering routine firm-scope and process questions without dispensing regulated legal/tax advice",
    ],
    salesAngle:
      "Qualify inbound consultation requests before they reach partner calendars while responding promptly to routine scope and office enquiries.",
    valueOutcomes: [
      "Partners spend discovery calls on well-scoped prospects instead of basic screening",
      "Every incoming enquiry carries full prior conversation context into the handoff",
    ],
    ctaExample:
      "Open to a 10-minute look at how a structured client-intake workflow could protect partner time?",
    complianceNote:
      "PROFESSIONAL SERVICES SAFEGUARD: Never imply automated legal, audit, or accounting advice. Focus strictly on enquiry intake, routing, and general firm information.",
    defaultSearchQueries: (geo, sub) => [
      `${geo} ${sub || "law firms legal consultancy"} official website practice areas contact`,
      `${geo} ${sub || "chartered accountants accounting consulting firm"} official website services contact`,
    ],
  },

  fitness_wellness: {
    id: "fitness_wellness",
    canonicalLabel: "Fitness & Wellness",
    searchLabel: "gyms fitness studios wellness centres spas",
    defaultRoles: [
      "Founder",
      "Co-founder",
      "Managing Director",
      "CEO",
      "Head of Operations",
      "General Manager",
      "Head of Sales",
    ],
    matchPattern:
      /\b(?:gym|fitness|pilates|yoga|crossfit|wellness|spa|ayurveda|nutritionist|dietitian|health\s+club|studio|salon)\b/i,
    commonSubpaths: [
      { path: "/memberships", pageType: "products" },
      { path: "/classes", pageType: "products" },
      { path: "/programs", pageType: "products" },
      { path: "/locations", pageType: "contact" },
      { path: "/about-us", pageType: "about" },
      { path: "/contact-us", pageType: "contact" },
    ],
    enquiryPatterns: [
      [/free\s+trial|book\s+(?:a\s+)?(?:trial|class|session)|membership/i, "Trial / membership enquiry workflow"],
      [/batch|schedule|timetable|personal\s+training|trainer/i, "Class timing & PT enquiries"],
      [/branches|studios|clubs/i, "Multi-branch routing"],
    ],
    potentialChallenges: [
      "Repeating membership tiers, class schedules, and trial options across branches and DMs",
      "Trial-pass prospects cooling off when front-desk follow-ups lag",
    ],
    potentialUseCases: [
      "Answering class timing, branch, and membership-overview questions consistently",
      "Qualifying trial and personal-training enquiries with goal and schedule context",
    ],
    salesAngle:
      "Convert more trial and membership enquiries by answering schedule and plan questions immediately and keeping follow-up context intact.",
    valueOutcomes: [
      "Prospective members receive instant, accurate branch and class details",
      "Front-desk teams focus on in-person tours and closing memberships",
    ],
    ctaExample:
      "Would a quick 10-minute look at a trial-booking and membership-enquiry flow be useful for your team?",
    complianceNote: null,
    defaultSearchQueries: (geo, sub) => [
      `${geo} ${sub || "fitness studios gyms chains"} official website membership contact`,
      `${geo} ${sub || "wellness centres spa yoga pilates studio"} official website contact`,
    ],
  },

  ecommerce_d2c: {
    id: "ecommerce_d2c",
    canonicalLabel: "E-commerce & D2C",
    searchLabel: "online retail D2C brands ecommerce",
    defaultRoles: [
      "Founder",
      "Co-founder",
      "CEO",
      "Head of E-commerce",
      "Head of Marketing",
      "Head of Customer Experience",
      "CRM Manager",
    ],
    matchPattern:
      /\b(?:e-?commerce|d2c|direct[- ]to[- ]consumer|online\s+store|skincare|cosmetics|beauty|fashion|apparel|clothing|personal\s*care|haircare|grooming|food\s*(?:&|and)\s*beverages?|coffee|snacks?|nutrition|supplement|jewellery|home\s*decor|shopify)\b/i,
    commonSubpaths: [
      { path: "/pages/contact", pageType: "contact" },
      { path: "/pages/contact-us", pageType: "contact" },
      { path: "/pages/faq", pageType: "faq" },
      { path: "/pages/shipping-policy", pageType: "policy" },
      { path: "/pages/return-policy", pageType: "policy" },
      { path: "/pages/about-us", pageType: "about" },
    ],
    enquiryPatterns: [
      [/track\s+(?:your\s+)?order|order\s+status|shipping|delivery/i, "Order & delivery enquiries"],
      [/return|refund|exchange|cancel/i, "Returns & exchange enquiries"],
      [/cod|cash\s+on\s+delivery|size\s+guide|ingredients|shade/i, "Pre-purchase product Q&A"],
    ],
    potentialChallenges: [
      "Support teams spending large blocks of time on repetitive product, shipping, and return-policy questions",
      "Pre-purchase buyers dropping off when product or policy questions go unanswered quickly",
      "Repeating order-enquiry context across returning customers",
    ],
    potentialUseCases: [
      "Handling repetitive product, shipping, and return-policy enquiries using verified store details",
      "Preserving customer-specific conversation context for returning buyers",
    ],
    salesAngle:
      "Clear repetitive pre-purchase, delivery-policy, and return enquiries quickly so your support team focuses on complex escalations and high-value orders.",
    valueOutcomes: [
      "Faster responses on product, sizing, shipping, and return questions",
      "Consistent answers grounded in your brand's real policies and catalog details",
      "Returning customers aren't forced to repeat prior context",
    ],
    ctaExample:
      "Open to a 10-minute walkthrough showing how ClientWeb handles recurring product and policy enquiries with customer context?",
    complianceNote:
      "E-COMMERCE SAFEGUARD: Never claim native Shopify, WooCommerce, BiteSpeed, Klaviyo, or order-database integrations.",
    defaultSearchQueries: (geo, sub) => [
      `${geo} ${sub || "D2C online retail brands"} official website contact support`,
      `${geo} ${sub || "ecommerce consumer brands"} official website about faq`,
    ],
  },

  general_services: {
    id: "general_services",
    canonicalLabel: "B2B & Consumer Services",
    searchLabel: "growing service businesses",
    defaultRoles: [
      "Founder",
      "Co-founder",
      "CEO",
      "Managing Director",
      "Head of Operations",
      "Head of Sales",
      "Head of Customer Experience",
    ],
    matchPattern: /a^/, // fallback only
    commonSubpaths: [
      { path: "/services", pageType: "products" },
      { path: "/about-us", pageType: "about" },
      { path: "/about", pageType: "about" },
      { path: "/contact-us", pageType: "contact" },
      { path: "/contact", pageType: "contact" },
      { path: "/faq", pageType: "faq" },
    ],
    enquiryPatterns: [
      [/enquir(?:y|ies)|contact\s+us|get\s+a?\s*quote|book\s+now|schedule\s+a?\s*call/i, "Inbound enquiry workflow"],
      [/pricing|packages?|plans?|consultation/i, "Service scope & pricing Q&A"],
    ],
    potentialChallenges: [
      "Teams losing hours manually answering repetitive service, availability, and process enquiries",
      "Slow or inconsistent replies to incoming leads across hours and channels",
    ],
    potentialUseCases: [
      "Answering recurring service and process questions consistently from verified company knowledge",
      "Qualifying incoming enquiries and retaining customer conversation context",
    ],
    salesAngle:
      "Handle recurring customer enquiries consistently and give your team pre-qualified context on every incoming conversation.",
    valueOutcomes: [
      "Faster, more consistent answers to routine service questions",
      "Sales and operations teams spend less time on initial screening",
    ],
    ctaExample:
      "Would a quick 10-minute walkthrough tailored to your enquiry workflow be worth a look?",
    complianceNote: null,
    defaultSearchQueries: (geo, sub) => [
      `${geo} ${sub || "service businesses"} official website services contact`,
      `${geo} ${sub || "companies"} official website enquiry about us`,
    ],
  },
});

const MATCH_ORDER: readonly IndustryId[] = [
  "healthcare",
  "real_estate",
  "education",
  "hospitality",
  "financial_services",
  "automotive",
  "professional_services",
  "fitness_wellness",
  "ecommerce_d2c",
];

export function detectIndustryIdsFromText(text: string): IndustryId[] {
  const matched: IndustryId[] = [];
  for (const id of MATCH_ORDER) {
    if (INDUSTRY_PLAYBOOKS[id].matchPattern.test(text)) {
      matched.push(id);
    }
  }
  return matched;
}

export function getIndustryPlaybook(industryOrId: string | null | undefined): IndustryPlaybook {
  if (!industryOrId) return INDUSTRY_PLAYBOOKS.general_services;
  const trimmed = industryOrId.trim();
  if (trimmed in INDUSTRY_PLAYBOOKS) {
    return INDUSTRY_PLAYBOOKS[trimmed as IndustryId];
  }
  const lower = trimmed.toLowerCase();
  for (const id of MATCH_ORDER) {
    const pb = INDUSTRY_PLAYBOOKS[id];
    if (pb.canonicalLabel.toLowerCase() === lower || pb.matchPattern.test(trimmed)) {
      return pb;
    }
  }
  return INDUSTRY_PLAYBOOKS.general_services;
}

/**
 * Extracts explicit sub-sector phrase if present (e.g. "coaching institutes", "dental clinics",
 * "hotels", "property developers", "law firms") for sharper search queries and personalisation.
 */
function extractSubSectorHint(text: string, industryId: IndustryId): string | null {
  const patterns: Partial<Record<IndustryId, RegExp>> = {
    healthcare: /\b(dental\s+clinics?|diagnostic\s+cent(?:re|er)s?|pathology\s+labs?|multispeciality\s+hospitals?|hospitals?|skin\s+clinics?|eye\s+hospitals?|fertility\s+clinics?|clinics?|healthcare\s+groups?)\b/i,
    real_estate: /\b(property\s+developers?|real\s+estate\s+agenc(?:y|ies)|real\s+estate\s+brokers?|property\s+management\s+compan(?:y|ies)|commercial\s+real\s+estate|builders?)\b/i,
    education: /\b(coaching\s+institutes?|training\s+cent(?:re|er)s?|universit(?:y|ies)|colleges?|exam\s+prep|edtech\s+compan(?:y|ies)|academ(?:y|ies))\b/i,
    hospitality: /\b(boutique\s+hotels?|heritage\s+hotels?|hotels?|resorts?|travel\s+compan(?:y|ies)|tour\s+operators?)\b/i,
    financial_services: /\b(insurance\s+agenc(?:y|ies)|financial\s+consultanc(?:y|ies)|wealth\s+management\s+firms?|tax\s+consultants?)\b/i,
    automotive: /\b(car\s+dealerships?|automobile\s+service\s+cent(?:re|er)s?|auto\s+dealerships?|ev\s+dealerships?|service\s+cent(?:re|er)s?)\b/i,
    professional_services: /\b(law\s+firms?|accounting\s+firms?|chartered\s+accountants?|consulting\s+agenc(?:y|ies)|digital\s+agenc(?:y|ies)|recruitment\s+firms?)\b/i,
    fitness_wellness: /\b(fitness\s+studios?|gyms?|wellness\s+cent(?:re|er)s?|yoga\s+studios?|pilates\s+studios?|spas?)\b/i,
    ecommerce_d2c:
      /\b(skincare(?:\s+brands?)?|beauty(?:\s+brands?)?|cosmetics(?:\s+brands?)?|fashion(?:\s+brands?)?|apparel(?:\s+brands?)?|personal\s*care(?:\s+brands?)?|haircare(?:\s+brands?)?|food\s+(?:and|&)\s+beverage(?:\s+brands?)?|nutrition(?:\s+brands?)?|supplement(?:\s+brands?)?|shopify(?:\s+stores?)?)\b/i,
  };
  const pat = patterns[industryId];
  const m = pat ? text.match(pat) : null;
  if (m) return m[1].trim().toLowerCase();
  if (industryId === "ecommerce_d2c") {
    const fallback = text.match(/\b(d2c(?:\s+brands?)?)\b/i);
    return fallback ? fallback[1].trim().toLowerCase() : null;
  }
  return null;
}

/**
 * Parses multi-industry prompts such as:
 * - "Find 30 healthcare businesses and 30 real estate companies in India"
 * - "Find 50 coaching institutes in Delhi NCR"
 * - "Find 25 hotels in Bangalore"
 * - "Find 40 growing businesses" (returns balanced multi-industry portfolio, NOT D2C!)
 */
export function parseMultiIndustryTargets(prompt: string): IndustryTarget[] {
  const results: IndustryTarget[] = [];
  const seen = new Set<IndustryId>();

  // First try clause-level "<count> ... <industry>" matching
  const clauses = prompt.split(/\s*(?:,\s*|\band\b|\bplus\b|&|\/)\s*/i);
  for (const clause of clauses) {
    const ids = detectIndustryIdsFromText(clause);
    if (ids.length === 0) continue;
    const countMatch = clause.match(/\b(\d{1,3})\s+/);
    const parsedCount = countMatch
      ? Math.max(5, Math.min(60, Number.parseInt(countMatch[1], 10)))
      : null;

    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const pb = INDUSTRY_PLAYBOOKS[id];
      results.push({
        industry: pb.canonicalLabel,
        industryId: id,
        count: parsedCount ?? 0,
        subSectorHint: extractSubSectorHint(clause, id),
      });
    }
  }

  // Fallback across whole prompt if clauses didn't catch multi-word names
  if (results.length === 0) {
    const ids = detectIndustryIdsFromText(prompt);
    for (const id of ids) {
      const pb = INDUSTRY_PLAYBOOKS[id];
      results.push({
        industry: pb.canonicalLabel,
        industryId: id,
        count: 0,
        subSectorHint: extractSubSectorHint(prompt, id),
      });
    }
  }

  // Overall count extraction when individual clauses omitted counts
  const overallMatch = prompt.match(/\b(\d{1,3})\s+(?:[a-z0-9&,\-\s]{0,45}\s+)?(?:brands?|companies|businesses|prospects|leads|startups|clinics|hospitals|hotels|resorts|institutes|centres|centers|firms|agencies|dealerships|gyms|studios|developers|brokers)\b/i);
  const overallCount = overallMatch
    ? Math.max(5, Math.min(80, Number.parseInt(overallMatch[1], 10)))
    : 30;

  // When NO industry is specified, diversify across multiple industries instead of defaulting to D2C!
  if (results.length === 0) {
    const perVertical = Math.max(5, Math.ceil(overallCount / DEFAULT_MULTI_INDUSTRY_PORTFOLIO.length));
    return DEFAULT_MULTI_INDUSTRY_PORTFOLIO.map((id) => ({
      industry: INDUSTRY_PLAYBOOKS[id].canonicalLabel,
      industryId: id,
      count: perVertical,
      subSectorHint: null,
    }));
  }

  // Distribute overall count evenly across any targets missing an explicit per-clause count
  const unspecified = results.filter((t) => t.count <= 0);
  if (unspecified.length > 0) {
    const assigned = results.reduce((sum, t) => sum + t.count, 0);
    const remaining = Math.max(unspecified.length * 5, overallCount - assigned);
    const share = Math.max(5, Math.round(remaining / unspecified.length));
    for (const target of unspecified) {
      target.count = share;
    }
  }

  return results;
}

export function extractGeographyAndLocation(
  prompt: string,
  fallbackCountry = "India",
): { country: string; location: string | null } {
  const cityPatterns: Array<[RegExp, string, string]> = [
    [/\bdelhi\s*ncr\b/i, "India", "Delhi NCR"],
    [/\b(?:new\s+)?delhi\b/i, "India", "Delhi"],
    [/\b(?:bangalore|bengaluru)\b/i, "India", "Bangalore"],
    [/\bmumbai\b/i, "India", "Mumbai"],
    [/\bhyderabad\b/i, "India", "Hyderabad"],
    [/\bpune\b/i, "India", "Pune"],
    [/\bchennai\b/i, "India", "Chennai"],
    [/\bkolkata\b/i, "India", "Kolkata"],
    [/\bahmedabad\b/i, "India", "Ahmedabad"],
    [/\bjaipur\b/i, "India", "Jaipur"],
    [/\bgurgaon|gurugram\b/i, "India", "Gurugram"],
    [/\bnoida\b/i, "India", "Noida"],
    [/\bdubai\b/i, "UAE", "Dubai"],
    [/\blondon\b/i, "UK", "London"],
    [/\bnew\s+york\b/i, "USA", "New York"],
  ];
  for (const [pat, country, location] of cityPatterns) {
    if (pat.test(prompt)) {
      return { country, location };
    }
  }

  if (/\bindia(?:n)?\b/i.test(prompt)) return { country: "India", location: null };
  if (/\b(?:usa|united states)\b/i.test(prompt)) return { country: "USA", location: null };
  if (/\b(?:uk|united kingdom)\b/i.test(prompt)) return { country: "UK", location: null };
  if (/\buae|united arab emirates\b/i.test(prompt)) return { country: "UAE", location: null };
  if (/\beurope\b/i.test(prompt)) return { country: "Europe", location: null };
  return { country: fallbackCountry, location: null };
}
