export const HELP_TEXT_RULES: Array<{ match: Record<string, string>; helpText: string }> = [
  {
    "match": {
      "title": "Please provide written instruction for your answer above:",
      "type": "text"
    },
    "helpText": "A short free-text box to explain your \"Yes\" answer above in your own words - what happened, when, and anything the buyer would want to know."
  },
  {
    "match": {
      "title": "Please provide written instruction for your answer above",
      "type": "text"
    },
    "helpText": "A short free-text box to explain your \"Yes\" answer above in your own words - what happened, when, and anything the buyer would want to know."
  },
  {
    "match": {
      "title": "Please provide written instruction for your answer above and supply copies of the relevant documents:",
      "type": "text"
    },
    "helpText": "Explain your answer in your own words, then attach any related paperwork (invoices, certificates, correspondence) as evidence."
  },
  {
    "match": {
      "title": "If yes, please give details",
      "type": "text"
    },
    "helpText": "Give a short, factual explanation - what it is, when it happened or was agreed, and who was involved. This helps the buyer's solicitor assess whether it needs following up."
  },
  {
    "match": {
      "title": "Important Notes",
      "type": "NOTE"
    },
    "helpText": "A free space to add anything relevant to this section that didn't fit elsewhere - the buyer's solicitor will read this alongside your other answers."
  },
  {
    "match": {
      "title": "About this notes",
      "type": "NOTE"
    },
    "helpText": "A free space to add anything relevant to this section that didn't fit elsewhere - the buyer's solicitor will read this alongside your other answers."
  },
  {
    "match": {
      "title": "Item Name",
      "type": "text"
    },
    "helpText": "A short, clear name for this item, e.g. \"Kitchen hob\" or \"Living room carpet\" - this is what the buyer will see listed against your answer."
  },
  {
    "match": {
      "title": "Room Name",
      "type": "text"
    },
    "helpText": "Which room this carpet (or other floor covering) is in, e.g. \"Living room\" or \"Bedroom 2\"."
  },
  {
    "match": {
      "title": "Item Description",
      "type": "text"
    },
    "helpText": "A brief description of the item - make, colour, condition, or anything else that helps the buyer identify exactly what's included."
  },
  {
    "match": {
      "title": "Room Description",
      "type": "text"
    },
    "helpText": "A brief description of the floor covering - material, colour, or condition - so the buyer knows exactly what's included."
  },
  {
    "match": {
      "title": "Inclusion Status",
      "type": "radio"
    },
    "helpText": "Whether this item is included in the sale price, excluded (the seller is taking it), or available separately by negotiation."
  },
  {
    "match": {
      "title": "Inclusion Type",
      "type": "radio"
    },
    "helpText": "Whether the item stays as part of the sale, or is being offered for sale separately to the buyer at an extra cost."
  },
  {
    "match": {
      "title": "Installation Type",
      "type": "RADIO"
    },
    "helpText": "Whether the appliance is built into the kitchen units (fitted) or sits on its own as a separate unit (freestanding) - this affects whether it's normally included in the sale."
  },
  {
    "match": {
      "title": "Enter your asking price for this item",
      "type": "date"
    },
    "helpText": "If you're offering this item for sale separately (rather than including it free with the property), enter the price you'd like for it - leave blank if it's simply included or excluded."
  },
  {
    "match": {
      "title": "Enter your asking price for this room",
      "type": "date"
    },
    "helpText": "If you're offering this floor covering for sale separately (rather than including it free with the property), enter the price you'd like for it - leave blank if it's simply included or excluded."
  },
  {
    "match": {
      "title": "Expiry / next-renewal date",
      "type": "DATE"
    },
    "helpText": "When this certificate or check needs to be renewed. Keeping this current helps you stay on top of your legal obligations as a landlord and avoid gaps in compliance."
  },
  {
    "match": {
      "title": "Are you aware of any claims under any of these guarantees or warranties?",
      "type": "RADIO"
    },
    "helpText": "Tells the buyer whether you've ever had to use this guarantee or warranty to fix a problem with the work - a past claim doesn't necessarily mean anything is currently wrong, but the buyer's solicitor will want to know what happened and whether it was resolved."
  },
  {
    "match": {
      "title": "Are you aware of anything that may breach the terms and conditions of any of these guarantees or warranties?",
      "type": "RADIO"
    },
    "helpText": "Guarantees and warranties usually come with conditions (e.g. using an approved installer for any further work, or having annual servicing). Answer \"Yes\" if you're aware of anything that might have invalidated the cover, even if you haven't made a claim."
  },
  {
    "match": {
      "sectionKey": "fixturesAndFittings",
      "scope": "part:photos",
      "type": "text"
    },
    "helpText": "Add any extra comments about this item - condition, age, or anything else the buyer should know."
  },
  {
    "match": {
      "sectionKey": "fixturesAndFittings",
      "scope": "part:comments",
      "type": "text"
    },
    "helpText": "Add any extra comments about this item - condition, age, or anything else the buyer should know."
  },
  {
    "match": {
      "title": "Please supply copies of the relevant documents:",
      "type": "upload"
    },
    "helpText": "Upload the certificate, permission, or agreement referred to above - PDF, photo, or scan all work."
  },
  {
    "match": {
      "title": "Please specify the following provider details.",
      "type": "multifieldform"
    },
    "helpText": "The name of the company that provides this service, plus any account or reference number you have for them - this helps the buyer take over the supply after completion."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "breaches_of_consent_conditions",
      "scope": "top-level"
    },
    "helpText": "This section asks if any of the works or alterations to the property were completed without approval, or did not comply with planning or building regulations."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "building_works",
      "scope": "part:change_of_use"
    },
    "helpText": "A change of use (e.g. converting an office or shop into a residential dwelling) needs planning permission from the local authority. If this has happened, the buyer will want to know when and whether the correct permission was obtained."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "building_works",
      "scope": "part:installation_of_replacement"
    },
    "helpText": "Since 1 April 2002, replacing windows, roof windows, roof lights or external glazed doors has needed either Building Regulations approval or sign-off under a FENSA/CERTASS self-certification scheme. If this was done, the buyer's solicitor will want to see the certificate."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "building_works",
      "scope": "part:addition_of_a_conservatory"
    },
    "helpText": "Most conservatories under 30m\u00b2 are exempt from Building Regulations if they meet certain conditions (separated from the house by external-quality doors, independent heating), but larger or non-compliant conservatories need formal approval. Flag when it was added and whether approval was obtained."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "building_works",
      "scope": "part:photos"
    },
    "helpText": "Upload the planning permission, Building Regulations approval, and Completion Certificate for the work above - or explain why none was needed or obtained."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "conservation_orders",
      "scope": "part:photos"
    },
    "helpText": "Upload the conservation area documentation or correspondence referred to above."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "listed_building",
      "scope": "part:photos"
    },
    "helpText": "Upload the listed building consent or related correspondence referred to above."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "planning_or_building_issues",
      "scope": "part:photos"
    },
    "helpText": "Explain the planning or building issue in your own words - what it is, when it was raised, and its current status."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "solar_battery_storage",
      "scope": "part:battery_details"
    },
    "helpText": "The make and model let the buyer check warranty status and expected lifespan; the storage capacity (kWh) tells them how much excess solar energy can be stored for use in the evening."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "solar_building_regs_certificate",
      "scope": "part:building_regs_cert_upload"
    },
    "helpText": "Upload the Building Regulations completion certificate for the solar panel installation (usually issued via the installer's MCS/competent person scheme)."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "solar_maintenance_agreement",
      "scope": "part:maintenance_agreement_doc"
    },
    "helpText": "Some solar installations come with an ongoing maintenance or service plan. If one exists, the buyer will usually need to take it over or be told how to arrange their own."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "solar_maintenance_agreement",
      "scope": "part:maintenance_agreement_doc_upload"
    },
    "helpText": "Upload a copy of the maintenance or servicing agreement for the solar panels."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "solar_national_grid",
      "scope": "part:fit_seg_in_place"
    },
    "helpText": "A Feed-in Tariff (FIT) or Smart Export Guarantee (SEG) pays you for electricity your solar panels export to the grid. These schemes are usually tied to the property, not the person, so the buyer needs to know if one is in place and how to take it over."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "solar_national_grid",
      "scope": "part:fit_seg_agreement_doc"
    },
    "helpText": "If a FIT/SEG agreement is in place, the buyer's solicitor will want to see the paperwork confirming the terms and how to transfer it."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "solar_national_grid",
      "scope": "part:fit_seg_agreement_doc_upload"
    },
    "helpText": "Upload a copy of the FIT or SEG agreement."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "solar_national_grid",
      "scope": "part:fit_seg_bill_doc"
    },
    "helpText": "A recent electricity bill showing the FIT/SEG credit confirms the scheme is live and roughly how much it's currently worth."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "solar_national_grid",
      "scope": "part:fit_seg_bill_doc_upload"
    },
    "helpText": "Upload a recent electricity bill showing the FIT/SEG credit."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "solar_national_grid",
      "scope": "part:fit_seg_transfer_details"
    },
    "helpText": "Each energy supplier has its own process for transferring a FIT/SEG agreement to a new owner - describe what you know of it, or note that the buyer should contact the supplier directly after completion."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "solar_panel_roof_lease",
      "scope": "part:photos"
    },
    "helpText": "Some solar installations are owned by a third party under a roof lease or rent-a-roof scheme rather than by the homeowner. Upload the lease or agreement so the buyer's solicitor can check what obligations transfer with the property."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "solar_panels_ownership",
      "scope": "part:solar_panels_owned_outright"
    },
    "helpText": "If the panels are owned outright, they're simply included in the sale. If not (e.g. under a lease or finance agreement), the buyer needs to know what they're taking on."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "solar_panels_ownership",
      "scope": "part:solar_panels_finance_details"
    },
    "helpText": "Describe the arrangement - who owns the panels, what the ongoing payments or terms are, and whether it can be transferred to the buyer."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "tree_preservation_orders",
      "scope": "part:photos"
    },
    "helpText": "Upload the Tree Preservation Order notice or related correspondence from the local authority."
  },
  {
    "match": {
      "sectionKey": "alterationsAndPlanning",
      "taskKey": "unfinished_works",
      "scope": "part:photos"
    },
    "helpText": "Describe what work is unfinished, why, and whether there's a plan or timescale to complete it - the buyer will want to understand what they're taking on."
  },
  {
    "match": {
      "sectionKey": "environmental",
      "taskKey": "energy_efficiency",
      "scope": "part:green_deal_bill_doc"
    },
    "helpText": "A Green Deal is a loan attached to the property (not the person) to pay for energy-efficiency improvements, repaid through the electricity bill. If one is in place, the buyer takes over the repayments, so they need to see evidence of it."
  },
  {
    "match": {
      "sectionKey": "environmental",
      "taskKey": "energy_efficiency",
      "scope": "part:photos"
    },
    "helpText": "Explain the Green Deal or energy-efficiency arrangement in your own words."
  },
  {
    "match": {
      "sectionKey": "environmental",
      "taskKey": "energy_efficiency",
      "scope": "part:green_deal_bill_doc_upload"
    },
    "helpText": "Upload a recent electricity bill showing the Green Deal charge."
  },
  {
    "match": {
      "sectionKey": "environmental",
      "taskKey": "Flooding",
      "scope": "part:does_the_property"
    },
    "helpText": "Select every type of flooding that has affected the property, even if it happened a long time ago or was minor - this helps the buyer and their insurer assess the real risk, not just what's visible today."
  },
  {
    "match": {
      "sectionKey": "environmental",
      "taskKey": "Flooding",
      "scope": "part:photos"
    },
    "helpText": "Give the date(s) of the flooding and which parts of the property were affected (e.g. garden only, ground floor, specific rooms) - this detail matters more to insurers than a simple yes/no."
  },
  {
    "match": {
      "sectionKey": "environmental",
      "taskKey": "Flooding",
      "scope": "part:flood_defences_details"
    },
    "helpText": "Describe any flood defences in place - flood barriers, air brick covers, non-return valves, raised electrics - and who installed or maintains them."
  },
  {
    "match": {
      "sectionKey": "environmental",
      "taskKey": "japanese_knotweed",
      "scope": "part:knotweed_plan_in_place"
    },
    "helpText": "Japanese knotweed is a notifiable invasive species that can affect mortgage lending. A professional treatment and management plan (usually backed by an insurance-backed guarantee) reassures the buyer and their lender that it's being properly dealt with."
  },
  {
    "match": {
      "sectionKey": "environmental",
      "taskKey": "japanese_knotweed",
      "scope": "part:knotweed_plan_doc"
    },
    "helpText": "Most reputable treatment plans come with an insurance-backed guarantee that can be transferred to the new owner - this is usually required by mortgage lenders."
  },
  {
    "match": {
      "sectionKey": "environmental",
      "taskKey": "japanese_knotweed",
      "scope": "part:photos"
    },
    "helpText": "Give any further detail on the knotweed - when it was identified, where on the property, and what's been done about it."
  },
  {
    "match": {
      "sectionKey": "environmental",
      "taskKey": "japanese_knotweed",
      "scope": "part:knotweed_plan_doc_upload"
    },
    "helpText": "Upload the management and treatment plan document."
  },
  {
    "match": {
      "sectionKey": "environmental",
      "taskKey": "japanese_knotweed",
      "scope": "part:knotweed_survey_doc"
    },
    "helpText": "A knotweed survey (often from a PCA-qualified surveyor) confirms the extent of the infestation and informs the treatment plan - lenders often ask for this."
  },
  {
    "match": {
      "sectionKey": "environmental",
      "taskKey": "japanese_knotweed",
      "scope": "part:knotweed_survey_doc_upload"
    },
    "helpText": "Upload the knotweed survey report."
  },
  {
    "match": {
      "sectionKey": "environmental",
      "taskKey": "radon",
      "scope": "part:photos"
    },
    "helpText": "A radon test measures levels of this naturally occurring radioactive gas, which can build up indoors in some parts of the UK. Upload the test result if you have one."
  },
  {
    "match": {
      "sectionKey": "boundaries",
      "taskKey": "adjacent_land_purchased",
      "scope": "part:photos"
    },
    "helpText": "Describe the land that was purchased, when, and from whom - this helps confirm it's properly reflected in the title plan."
  },
  {
    "match": {
      "sectionKey": "boundaries",
      "taskKey": "complex_boundaries",
      "scope": "part:photos"
    },
    "helpText": "Describe what makes the boundary complex or unclear - this gives the buyer's solicitor a head start before they review the title plan."
  },
  {
    "match": {
      "sectionKey": "boundaries",
      "taskKey": "moved_boundary_features",
      "scope": "part:photos"
    },
    "helpText": "Describe what was moved (fence, wall, hedge), when, and by whom - a moved boundary feature that doesn't match the title plan can affect what the buyer is legally entitled to."
  },
  {
    "match": {
      "sectionKey": "boundaries",
      "taskKey": "notices_under_the_party_wall_act_1996",
      "scope": "part:photos"
    },
    "helpText": "Describe the Party Wall notice - what work it relates to, which neighbour, and whether an award was agreed."
  },
  {
    "match": {
      "sectionKey": "disputesAndComplaints",
      "taskKey": "past_disputes_or_complaints",
      "scope": "part:photos"
    },
    "helpText": "Describe the dispute or complaint, when it happened, and how (or whether) it was resolved."
  },
  {
    "match": {
      "sectionKey": "disputesAndComplaints",
      "taskKey": "prospective_disputes_or_complaints",
      "scope": "part:photos"
    },
    "helpText": "Describe the dispute you're aware might arise - who it would involve and what it relates to."
  },
  {
    "match": {
      "sectionKey": "insurance",
      "taskKey": "buildings_insurance",
      "scope": "part:photos"
    },
    "helpText": "Describe any buildings insurance claims you've made - what the damage was, when, and the claim outcome. This is standard information insurers ask for when quoting the buyer a new policy."
  },
  {
    "match": {
      "sectionKey": "insurance",
      "taskKey": "landlord_insurance",
      "scope": "part:photos"
    },
    "helpText": "Explain why the property currently isn't insured, so the buyer understands the gap they'll need to fill before or at completion."
  },
  {
    "match": {
      "sectionKey": "insurance",
      "taskKey": "seller_insurance",
      "scope": "part:photos"
    },
    "helpText": "Explain why the property currently isn't insured, so the buyer understands the gap they'll need to fill before or at completion."
  },
  {
    "match": {
      "sectionKey": "noticesAndProposals",
      "taskKey": "proposals_to_develop_or_alter",
      "scope": "part:photos"
    },
    "helpText": "Describe the proposal - what's planned, by whom, and roughly when - even outline or early-stage plans can matter to a buyer."
  },
  {
    "match": {
      "sectionKey": "noticesAndProposals",
      "taskKey": "received_or_sent_notices",
      "scope": "part:photos"
    },
    "helpText": "Describe the notice - who sent or received it, what it relates to, and its current status."
  },
  {
    "match": {
      "sectionKey": "occupiers",
      "taskKey": "other_occupiers",
      "scope": "part:full_names_of_sellers"
    },
    "helpText": "List everyone aged 17 or over who lives at the property but isn't one of the sellers - the buyer's solicitor needs to confirm they'll agree to leave on completion."
  },
  {
    "match": {
      "sectionKey": "occupiers",
      "taskKey": "vacant_possession",
      "scope": "part:photos"
    },
    "helpText": "If you can't supply the tenancy agreement itself, provide other evidence (e.g. a solicitor's letter, Section 21 notice, or written confirmation from the tenant) that the property will be empty on completion."
  },
  {
    "match": {
      "sectionKey": "occupiers",
      "taskKey": "vacant_possession",
      "scope": "part:tenancy_agreement_doc_upload"
    },
    "helpText": "Upload the tenancy agreement (or notice ending it) referred to above."
  },
  {
    "match": {
      "sectionKey": "otherCharges",
      "taskKey": "charges_relating_to_the_property",
      "scope": "part:photos"
    },
    "helpText": "Describe the charge - what it's for, how much, how often, and who it's paid to."
  },
  {
    "match": {
      "sectionKey": "titleDeedsAndPlan",
      "taskKey": "title_deeds_review",
      "scope": "part:title_register_upload"
    },
    "helpText": "The Official Copy of the Title Register (from HM Land Registry) confirms legal ownership and lists any restrictions, charges or covenants on the property - one of the core documents a buyer's solicitor needs."
  },
  {
    "match": {
      "sectionKey": "titleDeedsAndPlan",
      "taskKey": "title_deeds_review",
      "scope": "part:title_plan_upload"
    },
    "helpText": "The Title Plan shows the exact registered boundaries of the property on an Ordnance Survey map - used to check the boundaries match what's on the ground."
  },
  {
    "match": {
      "sectionKey": "titleDeedsAndPlan",
      "taskKey": "title_deeds_review",
      "scope": "part:oc1_upload"
    },
    "helpText": "An OC1 is HM Land Registry's standard form for obtaining an official copy of the register - upload the result if you've already ordered one."
  },
  {
    "match": {
      "sectionKey": "titleDeedsAndPlan",
      "taskKey": "title_deeds_review",
      "scope": "part:oc2_upload"
    },
    "helpText": "An OC2 is HM Land Registry's form for obtaining official copies of documents referred to in the register (e.g. a lease or a covenant deed) - upload the result if you've already ordered one."
  },
  {
    "match": {
      "sectionKey": "transactionInformation",
      "taskKey": "special_requirements",
      "scope": "part:photos"
    },
    "helpText": "Note any particular timing needs around the moving date - e.g. a date you must avoid, or flexibility you can offer - so the buyer's solicitor can factor it into completion planning."
  },
  {
    "match": {
      "sectionKey": "transactionInformation",
      "taskKey": "transaction_information_questions",
      "scope": "part:sale_dependent_details"
    },
    "helpText": "Explain what your sale depends on (e.g. finding/completing a related purchase) and, if known, roughly when that's expected to be resolved."
  },
  {
    "match": {
      "sectionKey": "rightsAndInformalArrangements",
      "taskKey": "access_disputes_or_restrictions",
      "scope": "part:photos"
    },
    "helpText": "Explain the access dispute or restriction - who it involves, what it relates to, and its current status."
  },
  {
    "match": {
      "sectionKey": "rightsAndInformalArrangements",
      "taskKey": "facilities_crossing_the_property",
      "scope": "part:drains_agreement_details"
    },
    "helpText": "Describe the agreement covering the shared drain, pipe or wire - who it's with and what it covers - or supply a copy if you have one."
  },
  {
    "match": {
      "sectionKey": "rightsAndInformalArrangements",
      "taskKey": "facilities_crossing_the_property",
      "scope": "part:drains_agreement_doc"
    },
    "helpText": "If there's a formal agreement covering the shared facility, the buyer's solicitor will want to see it so the arrangement is clear going forward."
  },
  {
    "match": {
      "sectionKey": "rightsAndInformalArrangements",
      "taskKey": "facilities_crossing_the_property",
      "scope": "part:drains_agreement_doc_upload"
    },
    "helpText": "Upload the agreement covering the shared drain, pipe or wire."
  },
  {
    "match": {
      "sectionKey": "rightsAndInformalArrangements",
      "taskKey": "rights_benefiting_other_properties",
      "scope": "part:others_exercise_rights_details"
    },
    "helpText": "Describe which right is exercised, by whom (e.g. a neighbouring property), and how often."
  },
  {
    "match": {
      "sectionKey": "rightsAndInformalArrangements",
      "taskKey": "rights_benefiting_other_properties",
      "scope": "part:asked_others_contribute_details"
    },
    "helpText": "State whether the payment comes to you directly or goes to a third party (e.g. a management company), and the amount and frequency."
  },
  {
    "match": {
      "sectionKey": "rightsAndInformalArrangements",
      "taskKey": "rights_benefiting_other_properties",
      "scope": "part:others_rights_disagreement_details"
    },
    "helpText": "Describe the disagreement - who it's with, what it's about, and whether it's resolved."
  },
  {
    "match": {
      "sectionKey": "rightsAndInformalArrangements",
      "taskKey": "rights_benefiting_the_property",
      "scope": "part:exercise_rights_details"
    },
    "helpText": "Describe the right (e.g. a right of way, shared driveway) and how it's used in practice."
  },
  {
    "match": {
      "sectionKey": "rightsAndInformalArrangements",
      "taskKey": "rights_benefiting_the_property",
      "scope": "part:contribute_cost_details"
    },
    "helpText": "Give the amount, how often it's paid, and who it's paid to - this is information the buyer will need to budget for after completion."
  },
  {
    "match": {
      "sectionKey": "rightsAndInformalArrangements",
      "taskKey": "rights_benefiting_the_property",
      "scope": "part:rights_disagreement_details"
    },
    "helpText": "Describe the disagreement - who it's with, what it's about, and whether it's resolved."
  },
  {
    "match": {
      "sectionKey": "rightsAndInformalArrangements",
      "taskKey": "rights_over_neighbouring_property",
      "scope": "part:photos"
    },
    "helpText": "Explain the arrangement with the neighbouring property in your own words."
  },
  {
    "match": {
      "sectionKey": "rightsAndInformalArrangements",
      "taskKey": "shared_costs_maintenance_and_responsibilities",
      "scope": "part:photos"
    },
    "helpText": "Describe what's shared, who's responsible for what, and how costs are split."
  },
  {
    "match": {
      "sectionKey": "rightsAndInformalArrangements",
      "taskKey": "shared_services_and_utilities",
      "scope": "part:photos"
    },
    "helpText": "Describe the shared service or utility arrangement, including any informal agreement about costs."
  },
  {
    "match": {
      "sectionKey": "services",
      "taskKey": "central_heating",
      "scope": "part:photos"
    },
    "helpText": "Upload the gas safety completion certificate (e.g. Gas Safe Register, or historic CORGI) for the heating installation, or the \"exceptional circumstances\" form if one was issued instead."
  },
  {
    "match": {
      "sectionKey": "services",
      "taskKey": "central_heating",
      "scope": "part:boiler_install_date"
    },
    "helpText": "Knowing the boiler's age helps the buyer judge its remaining lifespan and whether it's still under manufacturer warranty."
  },
  {
    "match": {
      "sectionKey": "services",
      "taskKey": "connection_to_services_and_utilities",
      "scope": "part:company_services"
    },
    "helpText": "The name of the company that supplies this utility, plus any account reference - this helps the buyer take over the supply after completion."
  },
  {
    "match": {
      "sectionKey": "services",
      "taskKey": "connection_to_services_and_utilities",
      "scope": "part:small_sewage_treatment_plant_details"
    },
    "helpText": "The company or contractor who installed or services the private sewage treatment plant, plus any reference details."
  },
  {
    "match": {
      "sectionKey": "services",
      "taskKey": "connection_to_services_and_utilities",
      "scope": "part:shared_ground_air_source_heat_pumps_details"
    },
    "helpText": "The company responsible for the shared ground/air source heat pump system, plus any reference details."
  },
  {
    "match": {
      "sectionKey": "services",
      "taskKey": "drainage_and_sewerage",
      "scope": "part:tank_replaced"
    },
    "helpText": "Knowing the septic tank's age or last upgrade helps the buyer judge how much life it has left and whether it's likely to meet current regulations."
  },
  {
    "match": {
      "sectionKey": "services",
      "taskKey": "drainage_and_sewerage",
      "scope": "part:number_of_properties"
    },
    "helpText": "If the drainage or sewage system is shared with other properties, this tells the buyer how many households rely on it - relevant to maintenance costs and responsibility."
  },
  {
    "match": {
      "sectionKey": "services",
      "taskKey": "drainage_and_sewerage",
      "scope": "part:photos"
    },
    "helpText": "The company or contractor responsible for the shared drainage/sewage system, plus any reference details."
  },
  {
    "match": {
      "sectionKey": "services",
      "taskKey": "electricity",
      "scope": "part:photos"
    },
    "helpText": "Upload the electrical test certificate referred to above (e.g. an EICR or NICEIC certificate)."
  },
  {
    "match": {
      "sectionKey": "services",
      "taskKey": "electricity",
      "scope": "part:rewiring_work_schedule"
    },
    "helpText": "For each piece of electrical work, note roughly when it was done and, if known, who carried it out - this helps the buyer's solicitor understand the property's electrical history."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "alterations",
      "scope": "part:photos",
      "title": "Please describe what you complained about and the outcome."
    },
    "helpText": "Describe the complaint about the alteration - what it was about and how it was resolved."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "alterations",
      "scope": "part:photos",
      "title": "Upload proof of landlords consent for the alterations."
    },
    "helpText": "Most leases require the landlord's written consent before structural or internal alterations are made - upload that consent letter or licence to alter."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "building_safety_cladding_and_the_leaseholder_deed_of_certificate",
      "scope": "part:photos",
      "title": "Upload details of the proposed or completed remediation works."
    },
    "helpText": "If the building has (or had) unsafe cladding, upload details of the remediation plan or completed works - this is central to current building safety legislation and lender requirements."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "building_safety_cladding_and_the_leaseholder_deed_of_certificate",
      "scope": "part:deed_certificate"
    },
    "helpText": "The Leaseholder Deed of Certificate confirms your circumstances under the Building Safety Act 2022 (e.g. whether you own other properties) and determines what costs, if any, you can be charged for remediation."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "building_safety_cladding_and_the_leaseholder_deed_of_certificate",
      "scope": "part:photos",
      "title": "Please upload the Landlords Certificate and supporting evidence."
    },
    "helpText": "The Landlord's Certificate sets out the building's fire safety/cladding status and who is liable for remediation costs - a mandatory document for affected buildings under the Building Safety Act."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "complaints",
      "scope": "part:photos",
      "title": "Please describe the complaint(s) and how they were resolved."
    },
    "helpText": "Describe any complaints made to or by the landlord/managing agent and their outcome."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "complaints",
      "scope": "part:photos",
      "title": "Please describe what you complained about and the outcome."
    },
    "helpText": "Describe what the complaint was about and how it was resolved."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "consents",
      "scope": "part:photos"
    },
    "helpText": "If the landlord didn't give you a copy of the consent in writing, explain what was agreed and how (e.g. verbally, by email)."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "documents",
      "scope": "part:photos"
    },
    "helpText": "Upload the lease-related document referred to above."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "documents",
      "scope": "part:landlord_tenants"
    },
    "helpText": "Confirms who the landlord and tenants are under the lease, so the buyer's solicitor can check it matches the title register."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "enfranchisement",
      "scope": "part:photos",
      "title": "Please upload the formal notice served to the landlord."
    },
    "helpText": "Enfranchisement (buying the freehold or extending the lease as of right) starts with a formal notice to the landlord - upload a copy so the buyer can see where the process stands."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "enfranchisement",
      "scope": "part:photos",
      "title": "Please upload the collective purchase notice documentation."
    },
    "helpText": "A collective enfranchisement notice is served jointly by qualifying leaseholders to buy the freehold together - upload the notice and any related paperwork."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "enfranchisement",
      "scope": "part:photos",
      "title": "Please upload the response documentation."
    },
    "helpText": "Upload the landlord's formal response to the enfranchisement notice (acceptance, counter-notice, or rejection)."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "maintenance_and_service_charges",
      "scope": "part:photos",
      "title": "Please provide details on these expenses"
    },
    "helpText": "Give a breakdown of what the expense covers and the amount, so the buyer understands what they're taking on."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "maintenance_and_service_charges",
      "scope": "part:photos",
      "title": "Please provide details for any known problems in the last three years regarding the level of service charges or with the management"
    },
    "helpText": "Describe any disputes, sharp increases, or management concerns over the last three years - this is a common area of leasehold dissatisfaction buyers specifically ask about."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "maintenance_and_service_charges",
      "scope": "part:photos",
      "title": "Please provide details of any challenge made by the seller to the service charge or to any expense in the last three years."
    },
    "helpText": "If you've formally disputed a service charge or expense (e.g. via the First-tier Tribunal or directly with the managing agent), describe what happened and the outcome."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "maintenance_and_service_charges",
      "scope": "part:photos",
      "title": "Please give details of any cladding or suspected cladding in the building, and of any defects known or suspected that may create a building safety risk."
    },
    "helpText": "Describe any cladding (confirmed or suspected) and any known or suspected building safety defects - lenders increasingly require this to be disclosed upfront."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "maintenance_and_service_charges",
      "scope": "part:photos",
      "title": "Please give details of any difficulties known to the seller in the collection of service charges from other flat owners."
    },
    "helpText": "If other leaseholders in the building are behind on service charges, this can affect the building's overall finances and maintenance - describe what you know."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "maintenance_and_service_charges",
      "scope": "part:photos",
      "title": "Please give details of any service charges, rent, insurance premium or other financial contribution currently owed by the seller."
    },
    "helpText": "List any outstanding amounts you owe under the lease, so these can be cleared or accounted for at completion."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "ownership_and_management",
      "scope": "part:head_leaseholdert"
    },
    "helpText": "Some blocks are structured so the head lease is owned by a company controlled by the flat owners themselves (a \"right to manage\" or resident-owned freehold) rather than an external landlord - this affects how decisions about the building are made."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "ownership_and_management",
      "scope": "part:photos"
    },
    "helpText": "Add any further detail on how the building is owned and managed."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "the_property",
      "scope": "part:photos",
      "title": ""
    },
    "helpText": "Add any further detail relevant to the lease terms above."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "the_property",
      "scope": "part:increase_rent"
    },
    "helpText": "Give the annual ground rent amount and how often it's actually collected (e.g. annually, every 6 months)."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "the_property",
      "scope": "part:photos",
      "title": "How often is the rent reviewed?"
    },
    "helpText": "Many leases fix a review period (e.g. every 10, 25 or 33 years) after which the ground rent can increase - state how often this happens under your lease."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "the_property",
      "scope": "part:photos",
      "title": "How is the increase calculated?"
    },
    "helpText": "Describe the formula used (e.g. a fixed doubling, RPI-linked, or a set percentage) - this materially affects the property's long-term affordability and mortgageability."
  },
  {
    "match": {
      "sectionKey": "landlord_alarms",
      "scope": "top-level",
      "title": "Smoke & CO test record (PDF or photo)"
    },
    "helpText": "Smoke and carbon monoxide alarms must be tested and working at the start of every tenancy (and, for CO alarms, in any room with a solid fuel appliance). Upload your most recent test record."
  },
  {
    "match": {
      "sectionKey": "landlord_ast",
      "scope": "top-level"
    },
    "helpText": "Upload the current signed Assured Shorthold Tenancy agreement - this sets out the tenant's rights and obligations and is the core document for the let."
  },
  {
    "match": {
      "sectionKey": "landlord_deposit",
      "scope": "top-level",
      "title": "Deposit-protection certificate (PDF)"
    },
    "helpText": "By law, a tenant's deposit must be protected in a government-approved scheme within 30 days of receipt. Upload the certificate confirming it's protected."
  },
  {
    "match": {
      "sectionKey": "landlord_deposit",
      "scope": "top-level",
      "title": "Scheme"
    },
    "helpText": "Which government-approved deposit protection scheme the deposit is held with (e.g. DPS, MyDeposits, TDS)."
  },
  {
    "match": {
      "sectionKey": "landlord_deposit",
      "scope": "top-level",
      "title": "Date PI served"
    },
    "helpText": "The date the Prescribed Information (the legally required deposit details) was given to the tenant - this must happen within 30 days of receiving the deposit."
  },
  {
    "match": {
      "sectionKey": "landlord_deposit",
      "scope": "top-level",
      "title": "Method"
    },
    "helpText": "Whether the deposit is held as a custodial deposit (held by the scheme itself) or an insured deposit (held by you/the agent, with the scheme providing insurance)."
  },
  {
    "match": {
      "sectionKey": "landlord_eicr",
      "scope": "top-level"
    },
    "helpText": "An Electrical Installation Condition Report (EICR) is a legal requirement for rented properties, renewed at least every 5 years, confirming the fixed wiring is safe. Upload your current report."
  },
  {
    "match": {
      "sectionKey": "landlord_epc",
      "scope": "top-level"
    },
    "helpText": "An Energy Performance Certificate rates the property's energy efficiency and is a legal requirement to let it out. Upload your current certificate (valid for 10 years)."
  },
  {
    "match": {
      "sectionKey": "landlord_gas_safety",
      "scope": "top-level"
    },
    "helpText": "A CP12 Gas Safety Certificate, renewed annually by a Gas Safe registered engineer, is a legal requirement for any rented property with gas appliances. Upload your current certificate."
  },
  {
    "match": {
      "sectionKey": "landlord_how_to_rent",
      "scope": "top-level"
    },
    "helpText": "Landlords must give tenants the government's current How to Rent (or, under the Renters' Rights Act, its successor) guide at the start of the tenancy. Confirm this was done and upload evidence if you have it."
  },
  {
    "match": {
      "sectionKey": "landlord_insurance",
      "scope": "top-level",
      "title": "Landlord insurance schedule (PDF)"
    },
    "helpText": "Landlord insurance (covering buildings, and often rent guarantee and liability) differs from standard home insurance - upload your current policy schedule."
  },
  {
    "match": {
      "sectionKey": "landlord_inventory",
      "scope": "top-level",
      "title": "Move-in inventory & schedule of condition (PDF)"
    },
    "helpText": "A detailed move-in inventory, ideally with photos, is your main evidence if there's ever a dispute over deposit deductions at the end of a tenancy."
  },
  {
    "match": {
      "sectionKey": "landlord_legionella",
      "scope": "top-level",
      "title": "Legionella risk assessment (PDF)"
    },
    "helpText": "Landlords have a legal duty to assess the risk of Legionella bacteria in the property's water system. Upload your current risk assessment."
  },
  {
    "match": {
      "sectionKey": "landlord_pat_testing",
      "scope": "top-level",
      "title": "PAT testing report (PDF)"
    },
    "helpText": "Portable Appliance Testing checks that any electrical appliances you supply (kettle, toaster, etc.) are safe to use. While not always a strict legal requirement, it's strong evidence you've met your duty of care."
  },
  {
    "match": {
      "sectionKey": "landlord_right_to_rent",
      "scope": "top-level",
      "title": "Right-to-Rent check evidence (PDF or photo)"
    },
    "helpText": "Landlords in England must check and retain evidence that a tenant has the legal right to rent in the UK before the tenancy starts - upload your records of that check."
  },
  {
    "match": {
      "sectionKey": "landlord_white_goods",
      "scope": "top-level",
      "title": "Appliance manuals & warranties (PDF)"
    },
    "helpText": "Manuals and any remaining warranty for appliances you supply with the let (fridge, washing machine, etc.) help the tenant use them correctly and know what's covered if something breaks."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "top-level",
      "title": "What we love about our home?"
    },
    "helpText": "This is for the buyer-facing \"story\" of your home - the things that aren't captured by a standard list of facts. Pick whatever genuinely feels true; buyers consistently say this kind of detail is what makes a listing memorable."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:what_we_love_home"
    },
    "helpText": "Choose the things you've genuinely loved about living here - this helps a buyer picture themselves in the home, beyond just the floorplan and photos."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:what_we_love_area"
    },
    "helpText": "What makes the local area good to live in - this is often what tips a buyer's decision when two similar properties are being compared."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:street_quietness"
    },
    "helpText": "A rough sense of how quiet or busy the street is, day and night - useful context a buyer can't get from photos alone."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:morning_evening_light"
    },
    "helpText": "How the natural light changes through the day in the main rooms - helpful for a buyer imagining day-to-day life in the home."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:traffic_parking"
    },
    "helpText": "A realistic sense of parking availability and traffic levels nearby - one of the most common things buyers ask about on a viewing."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "top-level",
      "title": "What is your council tax band?"
    },
    "helpText": "Found on your council tax bill, or searchable by postcode on the VOA website - this tells buyers roughly what they'll pay each year."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "top-level",
      "title": "Roughly, what price are you hoping to sell for?"
    },
    "helpText": "Your rough asking price expectation - this helps set buyer expectations early and isn't a binding figure."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "top-level",
      "title": "What is the type of the ownership?"
    },
    "helpText": "Freehold means you own the building and the land outright. Leasehold means you own the property for a fixed term under a lease from a freeholder. Share of Freehold means leaseholders jointly own the freehold too - common in converted houses and some flats."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "top-level",
      "title": "Please enter the percentage of shared ownership and state how much rent you pay each year for the share that is not owned by you."
    },
    "helpText": "Under a shared ownership scheme, you own a percentage of the property and pay rent to a housing association on the remaining share - enter both figures so the buyer understands the full ongoing cost."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:expiry_length",
      "title": "Please enter the expiry date and length of your lease."
    },
    "helpText": "The remaining lease length is one of the biggest factors in a leasehold property's value and mortgageability - leases under around 80 years can be harder (and more expensive) to mortgage, so lenders and buyers pay close attention to this."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:rent_lease_info",
      "title": "If you have applied to extend the lease, buy the freehold of the property, or vary the terms of the lease, provide details of the date the application was made and whether it was accepted by the landlord."
    },
    "helpText": "If you've started (or completed) a lease extension or freehold purchase, this tells the buyer exactly where that process stands, since it can often be transferred to them part-way through."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:expiry_length",
      "title": "Advise how much ground rent your lease requires to be paid each year to your landlord."
    },
    "helpText": "Ground rent is a small annual payment to the freeholder required under most leases - some older leases have ground rent terms that escalate steeply, which lenders now scrutinise closely."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:increase_in_rent"
    },
    "helpText": "Check your lease for a rent review clause - many leases fix the ground rent for the whole term, but some include scheduled increases."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:increase_rent",
      "title": "How frequently will the rent increase? And the amount you will pay after the increase (if known)"
    },
    "helpText": "State how often the ground rent steps up (e.g. every 10, 25 years) and the new amount if your lease specifies it - this materially affects long-term affordability."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:increase_rent_calculation",
      "title": "How this increase is calculated?(If Known)"
    },
    "helpText": "Common methods include a fixed doubling, a set percentage increase, or linking to RPI/inflation - check your lease document for the exact clause."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:expiry_length",
      "title": "If your lease includes a service charge, it will set out the way the service charge is organised and what can be charged."
    },
    "helpText": "The service charge covers the cost of maintaining shared parts of the building (e.g. the roof, communal areas, buildings insurance) - give the current annual amount if you know it."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:service_charge_frequency"
    },
    "helpText": "How often the service charge invoice is issued and due - this affects the buyer's budgeting after completion."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:service_charge_basis"
    },
    "helpText": "A fixed charge is the same every year; a variable charge is reviewed (and can go up or down) based on actual costs incurred by the building."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:photos",
      "title": "Please upload supporting document."
    },
    "helpText": "Upload the lease, service charge statement, or other document referred to above."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:expiry_length",
      "title": "Indicate how many units there are in the commonhold and how much your owner is required to pay each year under the commonhold assessment."
    },
    "helpText": "Commonhold is a less common alternative to leasehold where each unit owner is a member of the commonhold association - the assessment is the shared cost of maintaining the building, similar in principle to a service charge."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:rent_lease_info",
      "title": "Does your commonhold community statement includes a reserve fund and how much your unit is required to pay each year into that fund?"
    },
    "helpText": "A reserve fund sets money aside for future major works, so the whole cost doesn't fall on owners unexpectedly in one year - state whether one exists and your annual contribution."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:increase_rent",
      "title": "Provide details of charges, including the cost and frequency of payments required."
    },
    "helpText": "List the ongoing charges associated with the commonhold, their amounts, and how often they're due."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:increase_rent_calculation",
      "title": "Additional charges pertaining to Access roads and footpaths"
    },
    "helpText": "Some commonhold/estate arrangements charge separately for maintaining shared access roads and footpaths - give the annual amount if applicable."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:photos",
      "title": "Provide a copy of the commonhold statement."
    },
    "helpText": "Upload the commonhold community statement, which sets out the rules and financial obligations for the building."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:property_type"
    },
    "helpText": "The general style of the property (detached, semi-detached, terraced, etc.) - standard information buyers filter by when searching."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:number_of_rooms"
    },
    "helpText": "How many bedrooms the property has - this is one of the first things buyers filter by."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:number_of_bathrooms"
    },
    "helpText": "How many bathrooms the property has."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:kitchen"
    },
    "helpText": "Any standout kitchen features (e.g. integrated appliances, open-plan layout) that are worth highlighting to a buyer."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:bathroom"
    },
    "helpText": "Any standout bathroom features worth highlighting to a buyer."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:living_space"
    },
    "helpText": "The main living spaces the property has, beyond bedrooms and bathrooms."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:flooring"
    },
    "helpText": "The flooring types used around the property - useful detail for buyers picturing the finish."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "part:features"
    },
    "helpText": "Any distinctive architectural or character features worth highlighting to a buyer."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "name_of_sellers_and_address_of_the_property",
      "scope": "top-level",
      "title": "Address of the Property"
    },
    "helpText": "The full registered address of the property being sold, used to match against the title register and local authority records."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "name_of_sellers_and_address_of_the_property",
      "scope": "part:property_address"
    },
    "helpText": "Enter the property's address exactly as it appears on your council tax bill or title deeds."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "name_of_sellers_and_address_of_the_property",
      "scope": "top-level",
      "title": ""
    },
    "helpText": "Confirms who the legal seller(s) are and your authority to sell, so the buyer's solicitor can match this against the title register."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "name_of_sellers_and_address_of_the_property",
      "scope": "part:full_names_of_sellers"
    },
    "helpText": "Enter the full legal name(s) of everyone who owns the property, exactly as they appear on the title register."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "name_of_sellers_and_address_of_the_property",
      "scope": "part:are_you_the_owner_of_the_property"
    },
    "helpText": "Confirms whether you're a registered owner, or acting on behalf of the owner (e.g. as an executor or under a Power of Attorney)."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "name_of_sellers_and_address_of_the_property",
      "scope": "part:are_completing_this_form_on_the_behalf_of_the_seller"
    },
    "helpText": "If you're not the owner yourself, state your legal capacity to act on their behalf - e.g. executor under a Grant of Probate, a trustee, or a director completing on behalf of a company."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "name_of_sellers_and_address_of_the_property",
      "scope": "part:company_details"
    },
    "helpText": "If the property is owned by a limited company, provide its registered name and company number so the buyer's solicitor can verify it at Companies House."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "seller_solicitor",
      "scope": "top-level"
    },
    "helpText": "Your solicitor's details, so the buyer's solicitor knows who to correspond with throughout the transaction."
  },
  {
    "match": {
      "sectionKey": "fixturesAndFittings",
      "title": "Item Name"
    },
    "helpText": "A short, clear name for this item, e.g. \"Kitchen hob\" or \"Living room curtains\" - this is what the buyer will see listed against your answer."
  },
  {
    "match": {
      "sectionKey": "leasehold",
      "taskKey": "notices",
      "scope": "part:photos",
      "title": ""
    },
    "helpText": "Upload the notice document referred to above."
  },
  {
    "match": {
      "sectionKey": "services",
      "taskKey": "central_heating",
      "title": "Please supply a copy of the document:"
    },
    "helpText": "Upload the compliance certificate or supporting document for the heating system referred to above."
  },
  {
    "match": {
      "sectionKey": "ownershipProfile",
      "taskKey": "give_your_home_a_story",
      "scope": "top-level",
      "title": "What is your asking price for the property?"
    },
    "helpText": "Your rough asking price expectation - this helps set buyer expectations early and isn't a binding figure."
  }
];
