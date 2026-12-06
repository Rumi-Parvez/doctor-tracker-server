import { connectDatabase, disconnectDatabase } from "../config/database.js";
import { connectAuthDatabase, disconnectAuthDatabase, auth, authDatabase } from "../auth/auth.js";
import { createAuthAccount, updateAuthRole } from "../auth/authService.js";
import { env } from "../config/env.js";
import { User } from "../models/user.model.js";
import { Category } from "../models/category.model.js";
import { Article } from "../models/article.model.js";
import { Follow } from "../models/follow.model.js";
import { Activity } from "../models/activity.model.js";
import { CareStatusHistory } from "../models/care-status-history.model.js";
import { slugify } from "../utils/slug.js";

// Verified HTTP-200 portrait pools strictly separated by gender
const maleDoctorAvatars = [
  "https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?auto=format&fit=crop&w=900&q=85",
  "https://cdn.stocksnap.io/img-thumbs/960w/KN1OCKC4Y2.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/XTPQ1UMFH1.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/P9LLUXMARB.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/SM1VMTYTTQ.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/GSBJXWRSDV.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/WTWX4BZ4FD.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/ET9TSSX4H6.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/FVE8PSHMKY.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/U1PTBWATO7.jpg",
  "https://upload.wikimedia.org/wikipedia/commons/9/99/Academik_Dr._Zan_Mitrev%2C_Skopje_Macedonia.jpg",
  "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c8/Azam_anwar.jpg/960px-Azam_anwar.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/6C4YTOELUE.jpg",
];

const femaleDoctorAvatars = [
  "https://images.unsplash.com/photo-1559839734-2b71ea197ec2?auto=format&fit=crop&w=900&q=85",
  "https://images.unsplash.com/photo-1594824476967-48c8b964273f?auto=format&fit=crop&w=900&q=85",
  "https://cdn.stocksnap.io/img-thumbs/960w/WINC1QDMT4.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/1IJGVZGUH3.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/KJZZ3VQWN9.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/1XDZJL33D4.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/PMZZ7WLOAJ.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/YZHPH1XOHC.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/TBEMNLXLVQ.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/LUNSDDWAIF.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/0DCSAGJ9CM.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/NC4RRN3TOV.jpg",
  "https://cdn.stocksnap.io/img-thumbs/960w/VKCF2FYI3D.jpg",
];

// Verified HTTP-200 topic-matched medical images per specialization
const topicCovers = {
  Cardiology: [
    "https://images.unsplash.com/photo-1505751172876-fa1923c5c528?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1576091160399-112ba8d25d1d?auto=format&fit=crop&w=1200&q=80",
    "https://upload.wikimedia.org/wikipedia/commons/7/78/Electrocardiogram_of_a_healthy_man%2C_21_years_old.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/9M1HWW2JFV.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/RAW1RLRTM7.jpg",
  ],
  Neurology: [
    "https://images.unsplash.com/photo-1559757175-0eb30cd8c063?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1559757148-5c350d0d3c56?auto=format&fit=crop&w=1200&q=80",
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/29/Sagittal_MRI_scan_of_brain_of_patient_with_Chiari_malformation.jpg/960px-Sagittal_MRI_scan_of_brain_of_patient_with_Chiari_malformation.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/d/d8/MRI_Scan_General_Illustration.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/e/e2/CSIRO_ScienceImage_3488_Patient_undergoing_MRI_scan_in_Westmead_Hospital_Sydney.jpg",
  ],
  Pediatrics: [
    "https://images.unsplash.com/photo-1512678080530-7760d81faba6?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1476703993599-0035a21b17a9?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1503454537195-1dcabb73ffb9?auto=format&fit=crop&w=1200&q=80",
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/1/10/Physical_exam_of_child_with_stethoscope_on_chest.jpeg/960px-Physical_exam_of_child_with_stethoscope_on_chest.jpeg",
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/4c/Physical_examination_of_child%2C_age_15_months.jpeg/960px-Physical_examination_of_child%2C_age_15_months.jpeg",
  ],
  Orthopedics: [
    "https://images.unsplash.com/photo-1571019613454-1cb2f99b2d8b?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1544367567-0f2fcb009e0b?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1517836357463-d25dfeac3438?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1534438327276-14e5300c3a48?auto=format&fit=crop&w=1200&q=80",
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/5/5f/Postoperative_X-ray_of_normal_knee_prosthesis%2C_lateral_view%2C_annotated.jpg/960px-Postoperative_X-ray_of_normal_knee_prosthesis%2C_lateral_view%2C_annotated.jpg",
  ],
  Dermatology: [
    "https://cdn.stocksnap.io/img-thumbs/960w/JF6DZWDDO3.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/HIZNJOUVSY.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/LRSAT4NCLS.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/CC9TYE8VJY.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/HT0IEUFSBY.jpg",
  ],
  "General Medicine": [
    "https://images.unsplash.com/photo-1584308666744-24d5c474f2ae?auto=format&fit=crop&w=1200&q=80",
    "https://cdn.stocksnap.io/img-thumbs/960w/GZWA3OWENX.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/IKOJT0M8IO.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/EDI8LWKSBB.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/TPI078T0IS.jpg",
  ],
  Endocrinology: [
    "https://images.unsplash.com/photo-1579154204601-01588f351e67?auto=format&fit=crop&w=1200&q=80",
    "https://upload.wikimedia.org/wikipedia/commons/f/f2/Blood_glucose_test_strip2.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/a/a0/Glucometer002.jpg",
    "https://images.unsplash.com/photo-1490645935967-10de6ba17061?auto=format&fit=crop&w=1200&q=80",
  ],
  Psychiatry: [
    "https://images.unsplash.com/photo-1541781774459-bb2af2f05b55?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1493836512294-502baa1986e2?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1506126613408-eca07ce68773?auto=format&fit=crop&w=1200&q=80",
    "https://cdn.stocksnap.io/img-thumbs/960w/TQTOTOJOMV.jpg",
  ],
  Gastroenterology: [
    "https://images.unsplash.com/photo-1490645935967-10de6ba17061?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1494390248081-4e521a5940db?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=1200&q=80",
    "https://cdn.stocksnap.io/img-thumbs/960w/28VMIPXPQ4.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/FY5YYPG1LS.jpg",
  ],
  Pulmonology: [
    "https://upload.wikimedia.org/wikipedia/commons/5/5b/Chest_xray_pacemaker_%28CardioNetworks_ECGpedia%29.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/RMDYXIJFJN.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/SA83WAUPEP.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/QWH3SVELZW.jpg",
  ],
  Ophthalmology: [
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b3/Slit_lamp_Eye_examination_by_Ophthalmologist.jpg/960px-Slit_lamp_Eye_examination_by_Ophthalmologist.jpg",
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d3/Slit_lamp_eye_exam.jpg/960px-Slit_lamp_eye_exam.jpg",
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/68/Luke_AFB_eye_exam.jpg/960px-Luke_AFB_eye_exam.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/LXZ77IYCTB.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/ATX4KHFRHK.jpg",
  ],
  ENT: [
    "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e7/Otoscope_exam.JPG/960px-Otoscope_exam.JPG",
    "https://upload.wikimedia.org/wikipedia/commons/6/66/Otoscope_for_ear_examination.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/TJSLVDWIA9.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/C8QXIJZDCF.jpg",
    "https://cdn.stocksnap.io/img-thumbs/960w/GEL2EZASDG.jpg",
  ],
};

// 26 real-style doctors (13 female, 13 male) with gender-accurate names & portraits and real Bangladesh/global hospitals
const doctorsSeed = [
  {
    fullName: "Dr. Sarah Ahmed",
    email: "sarah.ahmed@doctortracker.com",
    gender: "female",
    phone: "+880 1711-550101",
    specialization: "Cardiology",
    hospital: "Evercare Hospital Dhaka",
    qualification: "MBBS, MD (Cardiology), FACC",
    experienceYears: 14,
    bio: "Senior consultant cardiologist at Evercare Hospital Dhaka focusing on preventive cardiology, hypertension, and women's heart wellness.",
  },
  {
    fullName: "Dr. James Wilson",
    email: "james.wilson@doctortracker.com",
    gender: "male",
    phone: "+1 415-555-0102",
    specialization: "Neurology",
    hospital: "Mayo Clinic, Rochester",
    qualification: "MD, FAAN (Neurology)",
    experienceYears: 16,
    bio: "Attending neurologist at Mayo Clinic specializing in migraine disorders, stroke recovery, and neuroimaging diagnostics.",
  },
  {
    fullName: "Dr. Maria Khan",
    email: "maria.khan@doctortracker.com",
    gender: "female",
    phone: "+880 1711-550103",
    specialization: "Pediatrics",
    hospital: "Square Hospital Dhaka",
    qualification: "MBBS, FCPS (Pediatrics)",
    experienceYears: 11,
    bio: "Pediatric specialist at Square Hospital Dhaka dedicated to newborn development, childhood immunization, and respiratory care.",
  },
  {
    fullName: "Dr. David Chen",
    email: "david.chen@doctortracker.com",
    gender: "male",
    phone: "+1 216-555-0104",
    specialization: "Orthopedics",
    hospital: "Cleveland Clinic",
    qualification: "MD, FAAOS (Orthopedic Surgery)",
    experienceYears: 13,
    bio: "Orthopedic surgeon at Cleveland Clinic helping patients recover mobility after ligament, knee, and sports injuries.",
  },
  {
    fullName: "Dr. Emily Carter",
    email: "emily.carter@doctortracker.com",
    gender: "female",
    phone: "+1 410-555-0105",
    specialization: "Dermatology",
    hospital: "Johns Hopkins Hospital",
    qualification: "MD, FAAD (Dermatology)",
    experienceYears: 9,
    bio: "Clinical dermatologist at Johns Hopkins focused on eczema, acne therapy, and long-term skin barrier protection.",
  },
  {
    fullName: "Dr. Michael Brown",
    email: "michael.brown@doctortracker.com",
    gender: "male",
    phone: "+1 617-555-0106",
    specialization: "General Medicine",
    hospital: "Massachusetts General Hospital",
    qualification: "MD, FACP (Internal Medicine)",
    experienceYears: 19,
    bio: "Internal medicine physician at Massachusetts General Hospital guiding preventive screening and chronic disease management.",
  },
  {
    fullName: "Dr. Ayesha Rahman",
    email: "ayesha.rahman@doctortracker.com",
    gender: "female",
    phone: "+880 1711-550107",
    specialization: "Endocrinology",
    hospital: "United Hospital Limited, Dhaka",
    qualification: "MBBS, DEM, MD (Endocrinology)",
    experienceYears: 12,
    bio: "Consultant endocrinologist at United Hospital Dhaka helping patients manage diabetes, thyroid disorders, and metabolic health.",
  },
  {
    fullName: "Dr. Daniel Lee",
    email: "daniel.lee@doctortracker.com",
    gender: "male",
    phone: "+1 416-555-0108",
    specialization: "Psychiatry",
    hospital: "Toronto General Hospital",
    qualification: "MD, FRCPC (Psychiatry)",
    experienceYears: 10,
    bio: "Staff psychiatrist at Toronto General Hospital specializing in anxiety disorders, sleep medicine, and burnout recovery.",
  },
  {
    fullName: "Dr. Tariqul Islam",
    email: "tariqul.islam@doctortracker.com",
    gender: "male",
    phone: "+880 1711-550109",
    specialization: "Cardiology",
    hospital: "National Heart Foundation Hospital & Research Institute, Dhaka",
    qualification: "MBBS, FCPS (Medicine), MD (Cardiology)",
    experienceYears: 18,
    bio: "Interventional cardiologist at the National Heart Foundation Hospital treating coronary artery disease and heart failure.",
  },
  {
    fullName: "Dr. Nusrat Jahan",
    email: "nusrat.jahan@doctortracker.com",
    gender: "female",
    phone: "+880 1711-550110",
    specialization: "Gastroenterology",
    hospital: "Bangabandhu Sheikh Mujib Medical University (BSMMU)",
    qualification: "MBBS, FCPS, MD (Gastroenterology)",
    experienceYears: 13,
    bio: "Associate professor of gastroenterology at BSMMU focusing on liver health, IBS nutrition, and endoscopic care.",
  },
  {
    fullName: "Dr. Mahmudul Hasan",
    email: "mahmudul.hasan@doctortracker.com",
    gender: "male",
    phone: "+880 1711-550111",
    specialization: "Pulmonology",
    hospital: "Labaid Specialized Hospital, Dhaka",
    qualification: "MBBS, MD (Chest Diseases), FCCP",
    experienceYears: 15,
    bio: "Pulmonology consultant at Labaid Specialized Hospital managing asthma, COPD rehabilitation, and sleep apnea.",
  },
  {
    fullName: "Dr. Farhana Yasmin",
    email: "farhana.yasmin@doctortracker.com",
    gender: "female",
    phone: "+880 1711-550112",
    specialization: "Ophthalmology",
    hospital: "Ispahani Islamia Eye Institute and Hospital, Dhaka",
    qualification: "MBBS, FCPS (Ophthalmology), Fellowship (Retina)",
    experienceYears: 12,
    bio: "Retina and cataract specialist at Ispahani Islamia Eye Institute safeguarding vision for diabetic and senior patients.",
  },
  {
    fullName: "Dr. Kamrul Ahsan",
    email: "kamrul.ahsan@doctortracker.com",
    gender: "male",
    phone: "+880 1711-550113",
    specialization: "ENT",
    hospital: "Dhaka Medical College Hospital (DMCH)",
    qualification: "MBBS, MS (ENT), FCPS (Otolaryngology)",
    experienceYears: 17,
    bio: "Senior ENT surgeon at Dhaka Medical College Hospital managing sinus disorders, pediatric hearing loss, and voice care.",
  },
  {
    fullName: "Dr. Tasnim Chowdhury",
    email: "tasnim.chowdhury@doctortracker.com",
    gender: "female",
    phone: "+880 1711-550114",
    specialization: "Neurology",
    hospital: "Asgar Ali Hospital, Dhaka",
    qualification: "MBBS, MD (Neurology), MACP",
    experienceYears: 10,
    bio: "Clinical neurologist at Asgar Ali Hospital focused on epilepsy management, neuropathy, and headache clinics.",
  },
  {
    fullName: "Dr. Rafiqul Karim",
    email: "rafiqul.karim@doctortracker.com",
    gender: "male",
    phone: "+880 1711-550115",
    specialization: "Orthopedics",
    hospital: "Bangladesh Specialized Hospital, Dhaka",
    qualification: "MBBS, MS (Ortho), AO Fellow",
    experienceYears: 14,
    bio: "Joint replacement and spine trauma specialist at Bangladesh Specialized Hospital promoting early guided physiotherapy.",
  },
  {
    fullName: "Dr. Sabina Haque",
    email: "sabina.haque@doctortracker.com",
    gender: "female",
    phone: "+880 1711-550116",
    specialization: "Dermatology",
    hospital: "Ibn Sina Specialized Hospital, Dhaka",
    qualification: "MBBS, DDV, FCPS (Dermatology)",
    experienceYears: 11,
    bio: "Consultant dermatologist at Ibn Sina Specialized Hospital treating pigmentary disorders, allergies, and scalp conditions.",
  },
  {
    fullName: "Dr. Rezaul Bari",
    email: "rezaul.bari@doctortracker.com",
    gender: "male",
    phone: "+880 1711-550117",
    specialization: "Cardiology",
    hospital: "Ibrahim Cardiac Hospital & Research Institute, Dhaka",
    qualification: "MBBS, D-Card, MD (Cardiology)",
    experienceYears: 16,
    bio: "Consultant cardiologist at Ibrahim Cardiac Hospital specializing in diabetic heart disease and blood pressure control.",
  },
  {
    fullName: "Dr. Hannah Gallagher",
    email: "hannah.gallagher@doctortracker.com",
    gender: "female",
    phone: "+44 20-7188-0118",
    specialization: "General Medicine",
    hospital: "St Thomas' Hospital, London",
    qualification: "MBBS, MRCP (UK)",
    experienceYears: 12,
    bio: "Acute and preventive medicine consultant at St Thomas' Hospital London focused on chronic care coordination.",
  },
  {
    fullName: "Dr. Lukas Weber",
    email: "lukas.weber@doctortracker.com",
    gender: "male",
    phone: "+49 30-450-0119",
    specialization: "Gastroenterology",
    hospital: "Charite - Universitatsmedizin Berlin",
    qualification: "Dr. med., Facharzt fur Gastroenterologie",
    experienceYears: 13,
    bio: "Gastroenterologist at Charite Berlin researching gut microbiome nutrition and inflammatory bowel disease care.",
  },
  {
    fullName: "Dr. Mei Lin Tan",
    email: "meilin.tan@doctortracker.com",
    gender: "female",
    phone: "+65 6222-0120",
    specialization: "Endocrinology",
    hospital: "Singapore General Hospital (SGH)",
    qualification: "MBBS, MRCP, FAMS (Endocrinology)",
    experienceYears: 14,
    bio: "Senior endocrinologist at Singapore General Hospital focusing on continuous glucose monitoring and thyroid care.",
  },
  {
    fullName: "Dr. Arjun Verma",
    email: "arjun.verma@doctortracker.com",
    gender: "male",
    phone: "+1 212-555-0121",
    specialization: "Pulmonology",
    hospital: "Mount Sinai Hospital, New York",
    qualification: "MD, FCCP (Pulmonary & Critical Care)",
    experienceYears: 11,
    bio: "Pulmonologist at Mount Sinai Hospital focusing on adult asthma triggers, spirometry testing, and airway health.",
  },
  {
    fullName: "Dr. Sophia Anderson",
    email: "sophia.anderson@doctortracker.com",
    gender: "female",
    phone: "+44 20-7253-0122",
    specialization: "Ophthalmology",
    hospital: "Moorfields Eye Hospital, London",
    qualification: "MBChB, FRCOphth (Ophthalmology)",
    experienceYears: 15,
    bio: "Glaucoma and anterior segment specialist at Moorfields Eye Hospital dedicated to early vision preservation.",
  },
  {
    fullName: "Dr. Oliver Brooks",
    email: "oliver.brooks@doctortracker.com",
    gender: "male",
    phone: "+1 410-555-0123",
    specialization: "ENT",
    hospital: "Johns Hopkins Hospital",
    qualification: "MD, FACS (Otolaryngology)",
    experienceYears: 12,
    bio: "Otolaryngologist at Johns Hopkins Hospital treating chronic sinusitis, tinnitus, and sleep-disordered breathing.",
  },
  {
    fullName: "Dr. Nadia Siddiqui",
    email: "nadia.siddiqui@doctortracker.com",
    gender: "female",
    phone: "+880 1711-550124",
    specialization: "Psychiatry",
    hospital: "Square Hospital Dhaka",
    qualification: "MBBS, FCPS (Psychiatry)",
    experienceYears: 9,
    bio: "Consultant psychiatrist at Square Hospital Dhaka focusing on stress resilience, postpartum wellbeing, and CBT guidance.",
  },
  {
    fullName: "Dr. Benjamin Foster",
    email: "benjamin.foster@doctortracker.com",
    gender: "male",
    phone: "+1 507-555-0125",
    specialization: "Pediatrics",
    hospital: "Mayo Clinic, Rochester",
    qualification: "MD, FAAP (Pediatrics)",
    experienceYears: 14,
    bio: "General pediatrician at Mayo Clinic supporting adolescent preventive medicine, allergies, and family wellness.",
  },
  {
    fullName: "Dr. Samira Alam",
    email: "samira.alam@doctortracker.com",
    gender: "female",
    phone: "+880 1711-550126",
    specialization: "General Medicine",
    hospital: "Evercare Hospital Dhaka",
    qualification: "MBBS, FCPS (Medicine)",
    experienceYears: 10,
    bio: "Internal medicine specialist at Evercare Hospital Dhaka offering comprehensive adult health checkups and fever workups.",
  },
];

// Map each specialization to its matching article category & 5 topic templates so EVERY doctor owns 4-5 tailored articles
const specializationTopicMap = {
  Cardiology: {
    category: "Heart Health",
    topics: [
      { title: "Understanding Resting Blood Pressure Readings", desc: "How to measure blood pressure accurately at home and recognise healthy trends." },
      { title: "Early Warning Signs of Coronary Artery Strain", desc: "Key chest, breath, and fatigue symptoms that warrant timely cardiac review." },
      { title: "ECG Basics: What a Routine Tracing Shows", desc: "A clear patient guide to rhythm intervals and why doctors order electrocardiograms." },
      { title: "Cholesterol Ratios and Heart-Protective Daily Habits", desc: "Practical nutrition and walking targets that support healthy arterial function." },
      { title: "Sodium Balance and Blood Pressure Control", desc: "Simple pantry swaps to reduce hidden sodium without sacrificing flavor." },
      { title: "Post-Cardiac Event Exercise Progression", desc: "How supervised movement rebuilds stamina safely after heart treatment." },
    ],
  },
  Neurology: {
    category: "Brain & Nerve Care",
    topics: [
      { title: "Differentiating Tension Headaches from Migraines", desc: "Pattern clues, aura symptoms, and trigger tracking for clearer consultations." },
      { title: "FAST Stroke Signs Every Household Should Know", desc: "Why minutes matter in acute neurological care and how to act immediately." },
      { title: "Understanding Brain MRI Reports in Plain Language", desc: "What common terms on neurological imaging scans mean for patient care." },
      { title: "Peripheral Neuropathy: Early Tingling and Nerve Care", desc: "Causes of tingling in hands and feet and steps to protect nerve health." },
      { title: "Restorative Sleep and Neurological Recovery", desc: "How deep sleep supports memory consolidation and lowers migraine frequency." },
    ],
  },
  Pediatrics: {
    category: "Child Care",
    topics: [
      { title: "Childhood Fever: Home Care and Red-Flag Signs", desc: "When to monitor hydration at home and when a pediatrician needs to examine your child." },
      { title: "Keeping Routine Childhood Vaccinations on Track", desc: "Why timely immunization schedules build lasting protection during school years." },
      { title: "Growth Milestones in the First Five Years", desc: "Tracking speech, motor skills, and nutrition alongside routine well-child visits." },
      { title: "Managing Seasonal Allergies and Wheezing in Kids", desc: "Practical home steps to reduce dust triggers and ease childhood nasal congestion." },
      { title: "Balanced School Lunches for Growing Energy", desc: "Simple protein, fiber, and hydration habits that help children thrive daily." },
    ],
  },
  Orthopedics: {
    category: "Bone & Joint Care",
    topics: [
      { title: "Protecting Knee Cartilage During Daily Stairs and Walks", desc: "Low-impact strengthening habits that take strain off sensitive knee joints." },
      { title: "Post-Fracture and Ligament Rehabilitation Timelines", desc: "What happens from cast removal through guided range-of-motion physiotherapy." },
      { title: "Desk Posture and Cervical Spine Strain Prevention", desc: "Ergonomic screen height and micro-break stretches for neck and upper back comfort." },
      { title: "When Joint Swelling Needs an Orthopedic X-Ray", desc: "Distinguishing mild overuse soreness from structural joint injuries." },
      { title: "Warm-Up Conditioning to Prevent Sports Sprains", desc: "Dynamic five-minute ankle and hip activation routines before activity." },
    ],
  },
  Dermatology: {
    category: "Skin & Dermatology",
    topics: [
      { title: "Repairing a Compromised Skin Barrier Gently", desc: "Why harsh scrubs worsen dryness and which ceramide routines restore comfort." },
      { title: "Daily Broad-Spectrum Sunscreen in Humid Climates", desc: "Choosing non-comedogenic SPF protection that works year-round." },
      { title: "Evidence-Based Acne Routines Without Over-Exfoliating", desc: "Balancing retinoids, benzoyl peroxide, and moisturizers patiently." },
      { title: "Recognising Eczema Flares vs Fungal Skin Rashes", desc: "Why targeted clinical evaluation prevents steroid misuse on skin lesions." },
      { title: "Checking Changing Moles with the ABCDE Rule", desc: "Simple visual checks to catch atypical skin spots early." },
    ],
  },
  "General Medicine": {
    category: "General Wellness",
    topics: [
      { title: "Annual Preventive Lab Tests Worth Discussing", desc: "Understanding CBC, lipid panels, kidney checks, and fasting glucose baselines." },
      { title: "Safe Antibiotic Stewardship for Everyday Infections", desc: "Why viral colds do not improve with antibiotics and how to recover safely." },
      { title: "Hydration, Electrolytes, and Summer Heat Exhaustion", desc: "Early warning signs of dehydration and practical oral rehydration strategies." },
      { title: "Preparing a Clear Medication List for Appointments", desc: "Why documenting doses and supplements prevents unsafe drug interactions." },
      { title: "Recovering Stamina After Viral Illnesses", desc: "Pacing daily activity and rest cleanly over two to four weeks post-recovery." },
    ],
  },
  Endocrinology: {
    category: "Diabetes & Hormones",
    topics: [
      { title: "Interpreting HbA1c Alongside Daily Glucometer Logs", desc: "How three-month glucose averages complement pre-meal fingerstick readings." },
      { title: "Understanding TSH and Thyroid Function Panels", desc: "Subtle fatigue and weight clues that point toward thyroid hormone imbalance." },
      { title: "Balanced Low-Glycemic Meal Timing for Steady Energy", desc: "Pairing complex carbohydrates with fiber and protein to smooth glucose spikes." },
      { title: "Foot Care and Retinal Checks in Long-Term Diabetes", desc: "Annual preventive screenings that protect circulation and eyesight." },
      { title: "Vitamin D, Calcium, and Bone Density After 40", desc: "Endocrine factors behind bone turnover and practical lab monitoring." },
    ],
  },
  Psychiatry: {
    category: "Mental Health",
    topics: [
      { title: "Recognising Workplace Burnout Before Exhaustion Peaks", desc: "Emotional and physical fatigue signals that call for structured rest and support." },
      { title: "Cognitive Habits for Managing Everyday Anxiety", desc: "Grounding techniques and structured worry time backed by clinical psychology." },
      { title: "Consistent Sleep Architecture for Emotional Resilience", desc: "How morning daylight and wind-down cues stabilize circadian mood rhythms." },
      { title: "Starting an Open Conversation About Mental Health Care", desc: "What to expect during an initial psychiatric consultation and care plan." },
      { title: "Mindful Breathing Practices to Calm Stress Responses", desc: "Slow paced breathing exercises that gently lower sympathetic arousal." },
    ],
  },
  Gastroenterology: {
    category: "Digestive Health",
    topics: [
      { title: "Managing Acid Reflux Through Meal Timing and Posture", desc: "Why late-night meals trigger heartburn and simple evening adjustments." },
      { title: "Soluble vs Insoluble Fiber for Sensitive Digestion", desc: "Gradually balancing oats, vegetables, and hydration for gut regularity." },
      { title: "Understanding Fatty Liver Ultrasound Findings Early", desc: "Reversible lifestyle habits that reduce liver inflammation effectively." },
      { title: "Recognizing IBS Triggers Without Extreme Elimination", desc: "Keeping a calm two-week food and symptom journal for gastroenterology review." },
      { title: "When Persistent Abdominal Bloating Needs Screening", desc: "Clinical signs that justify celiac, H. pylori, or endoscopic evaluation." },
    ],
  },
  Pulmonology: {
    category: "Respiratory Health",
    topics: [
      { title: "Proper Inhaler Technique for Better Asthma Control", desc: "Why spacer devices and breath-hold timing double lung medication delivery." },
      { title: "What Spirometry Breathing Tests Measure", desc: "Understanding FEV1 and peak flow trends in chronic airway care." },
      { title: "Indoor Air Quality and Allergic Airway Triggers", desc: "Reducing dust mites, dampness, and smoke exposure in bedrooms." },
      { title: "Pursed-Lip Breathing for Shortness of Breath Relief", desc: "Simple pulmonary rehabilitation techniques to improve airflow comfort." },
      { title: "Distinguishing Acute Bronchitis from Pneumonia Signs", desc: "Fever, chest pain, and oxygen clues that require prompt medical assessment." },
    ],
  },
  Ophthalmology: {
    category: "Eye & Vision Care",
    topics: [
      { title: "Digital Eye Strain and the 20-20-20 Visual Rule", desc: "Relieving dry eyes and focusing fatigue during extended screen work." },
      { title: "Silent Glaucoma: Why Eye Pressure Checks Matter", desc: "How routine slit-lamp and optic nerve exams catch peripheral vision loss early." },
      { title: "Diabetic Retinopathy Screening Before Symptoms Start", desc: "Why dilated annual retinal exams protect long-term visual acuity." },
      { title: "Early Signs of Cataracts and Clear Surgical Options", desc: "Understanding glare sensitivity, cloudy lenses, and modern intraocular care." },
      { title: "Safe Contact Lens Hygiene to Prevent Corneal Ulcers", desc: "Essential solution storage and replacement habits every wearer should follow." },
    ],
  },
  ENT: {
    category: "ENT & Hearing",
    topics: [
      { title: "Chronic Sinus Pressure vs Seasonal Allergic Rhinitis", desc: "Targeted saline irrigation and medical evaluation for recurring nasal blockages." },
      { title: "Protecting Inner-Ear Hearing from Loud Headphone Use", desc: "Safe decibel limits and early ringing signs of noise-induced strain." },
      { title: "Why Cotton Swabs Harm Ear Canals and Eardrums", desc: "How natural earwax clears itself and safe clinical otoscope removal." },
      { title: "Vocal Cord Hydration for Teachers and Frequent Speakers", desc: "Preventing hoarseness and reflux-related throat irritation naturally." },
      { title: "Snoring, Morning Fatigue, and Obstructive Sleep Apnea", desc: "Airway evaluation steps when loud snoring disrupts restorative rest." },
    ],
  },
};

const patientConditions = [
  "Hypertension",
  "Type 2 Diabetes",
  "Migraine Care",
  "Knee Rehabilitation",
  "Allergic Dermatitis",
  "Preventive Checkup",
  "Thyroid Follow-up",
  "Asthma Management",
];

const patientNames = [
  "Alex Morgan", "Priya Sharma", "Daniel Roberts", "Sofia Martinez", "Liam O'Connor",
  "Nadia Hossain", "Ethan Walker", "Chloe Bennett", "Omar Farouk", "Grace Kim",
  "Noah Thompson", "Isabella Rossi", "Arjun Mehta", "Mia Anderson", "Lucas Silva",
  "Hannah Wright", "Yusuf Ali", "Emma Johansson", "Ryan Patel", "Layla Hassan",
  "Oliver Brooks", "Ava Nguyen", "Samuel Okafor", "Elena Petrova", "Jack Turner",
  "Zara Iqbal", "Benjamin Clark", "Maya Singh", "Leo Fischer", "Fatima Noor",
];

const categoriesSeed = [
  { name: "Heart Health", description: "Practical, evidence-based education about cardiovascular wellness." },
  { name: "General Wellness", description: "Everyday habits for energy, sleep, and long-term wellbeing." },
  { name: "Nutrition", description: "Balanced eating guidance for real, busy lives." },
  { name: "Fitness", description: "Safe movement, mobility, and exercise awareness." },
  { name: "Mental Health", description: "Compassionate education about stress, mood, and rest." },
  { name: "Child Care", description: "Supportive guidance for parents and growing children." },
  { name: "Brain & Nerve Care", description: "Guidance on headaches, stroke awareness, sleep, and neurological health." },
  { name: "Skin & Dermatology", description: "Evidence-based routines for skin barrier protection and common conditions." },
  { name: "Bone & Joint Care", description: "Rehabilitation, posture, and musculoskeletal recovery guidance." },
  { name: "Diabetes & Hormones", description: "Clear education for glucose balance, thyroid health, and metabolic care." },
  { name: "Digestive Health", description: "Gut-friendly habits, reflux awareness, and hepatic wellness." },
  { name: "Respiratory Health", description: "Airway care, asthma inhaler habits, and lung fitness." },
  { name: "Eye & Vision Care", description: "Preventive screenings and everyday protection for clear eyesight." },
  { name: "ENT & Hearing", description: "Practical ear, sinus, voice, and airway sleep care." },
];

function buildSpecialtyArticles() {
  const generated = [];
  const globalSuffixes = [
    "Clinical Insights",
    "Patient Guide",
    "Practical Checklist",
    "Care Overview",
    "Preventive Steps",
    "Daily Routine",
  ];

  doctorsSeed.forEach((doc, docIndex) => {
    const config = specializationTopicMap[doc.specialization];
    const covers = topicCovers[doc.specialization] || topicCovers["General Medicine"];
    // 5 articles for odd/even mix -> 4 to 6 articles per doctor
    const count = docIndex % 3 === 0 ? 6 : docIndex % 2 === 0 ? 5 : 4;
    const doctorLast = doc.fullName.replace(/^Dr\.\s+/i, "").split(" ").pop();

    for (let j = 0; j < count; j += 1) {
      const topic = config.topics[j % config.topics.length];
      const coverUrl = covers[(j + docIndex) % covers.length];
      // First doctor/first 20 articles have varied moderation statuses cleanly, majority published
      let status = "published";
      if (j === count - 1 && docIndex % 7 === 4) status = "pending";
      else if (j === count - 1 && docIndex % 9 === 5) status = "draft";
      else if (j === count - 1 && docIndex === 10) status = "rejected";
      else if (j === count - 1 && docIndex === 15) status = "unpublished";

      const needsDistinctPrefix = docIndex >= 8;
      const title = needsDistinctPrefix
        ? `${topic.title} — ${globalSuffixes[(docIndex + j) % globalSuffixes.length]} by Dr. ${doctorLast}`
        : `${topic.title} (${doctorLast})`;

      generated.push({
        authorIndex: docIndex,
        specialization: doc.specialization,
        qualification: doc.qualification,
        hospital: doc.hospital,
        category: config.category,
        title,
        desc: `${topic.desc} Prepared by ${doc.fullName} (${doc.qualification}) at ${doc.hospital}.`,
        coverImage: coverUrl,
        status,
      });
    }
  });

  return generated;
}

function articleContent(item, doctor) {
  const specialization = doctor.doctorProfile?.specialization || item.specialization || "General Medicine";
  const qualification = doctor.doctorProfile?.qualification || item.qualification || "MBBS";
  const hospital = doctor.doctorProfile?.hospital || item.hospital || "Medical Center";

  return `${item.desc}

Clinical Perspective (${doctor.fullName}, ${qualification} — ${hospital}):
Good health information should feel clear, practical, and calm. Every patient's history is different, so these principles are meant to help you prepare informed questions for an in-person or follow-up medical consultation rather than replace individualized care.

1. Recognise Baseline Patterns
Keep track of when symptoms start, what eases them, and how they interact with sleep, hydration, or medication timing. Bringing concrete timelines helps your ${specialization.toLowerCase()} specialist pinpoint root causes faster.

2. Start With Consistent Daily Adjustments
Small, repeatable habits consistently outperform short-term extremes. Follow dosage schedules accurately, note any side effects early, and give your care team clear feedback during scheduled check-ins.

3. Know When to Seek Timely Review
If symptoms worsen abruptly, interrupt daily rest, or fail to respond as expected, arrange prompt clinical evaluation at a qualified facility.

This article is part of the Doctor Tracker educational library authored and reviewed within the ${specialization} department.`;
}

function daysAgo(days) {
  return new Date(Date.now() - Math.max(0, days) * 24 * 60 * 60 * 1000);
}

async function seed() {
  console.log("[seed] connecting...");
  await connectDatabase();
  await connectAuthDatabase();

  console.log("[seed] clearing application and authentication data...");
  await Promise.all([
    User.deleteMany({}),
    Category.deleteMany({}),
    Article.deleteMany({}),
    Follow.deleteMany({}),
    Activity.deleteMany({}),
    CareStatusHistory.deleteMany({}),
    authDatabase.collection("user").deleteMany({}),
    authDatabase.collection("account").deleteMany({}),
    authDatabase.collection("session").deleteMany({}),
    authDatabase.collection("verification").deleteMany({}),
  ]);

  const adminAccount = await auth.api.signUpEmail({
    body: {
      name: env.ADMIN_NAME,
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
      role: "patient",
      phone: "+880 1711-550100",
      image: maleDoctorAvatars[0],
    },
    headers: new Headers({ origin: env.BETTER_AUTH_URL }),
    asResponse: false,
  });
  await updateAuthRole(env.ADMIN_EMAIL, "admin");
  const admin = await User.findOne({ authId: adminAccount.user.id });
  admin.role = "admin";
  admin.patientProfile = undefined;
  await admin.save();
  await authDatabase.collection("session").deleteMany({ userId: adminAccount.user.id });
  await User.collection.updateOne({ _id: admin._id }, { $set: { createdAt: daysAgo(210) } });

  console.log(`[seed] creating ${doctorsSeed.length} doctors (gender-matched portraits & verified hospitals)...`);
  const doctorPassword = process.env.SEED_DOCTOR_PASSWORD || "Doctor@123";
  const doctors = [];
  let maleIdx = 0;
  let femaleIdx = 0;

  for (let i = 0; i < doctorsSeed.length; i += 1) {
    const d = doctorsSeed[i];
    const avatar =
      d.gender === "female"
        ? femaleDoctorAvatars[femaleIdx++ % femaleDoctorAvatars.length]
        : maleDoctorAvatars[maleIdx++ % maleDoctorAvatars.length];

    const doctor = await createAuthAccount({
      fullName: d.fullName,
      email: d.email,
      password: doctorPassword,
      phone: d.phone,
      avatar,
      role: "doctor",
    });
    doctor.status = "active";
    doctor.doctorProfile = {
      specialization: d.specialization,
      hospital: d.hospital,
      qualification: d.qualification,
      experienceYears: d.experienceYears,
      bio: d.bio,
    };
    await doctor.save();
    const joinedDaysAgo = Math.max(1, 200 - i * 7);
    await User.collection.updateOne(
      { _id: doctor._id },
      { $set: { createdAt: daysAgo(joinedDaysAgo), updatedAt: daysAgo(joinedDaysAgo) } }
    );
    doctors.push(doctor);
  }

  console.log("[seed] creating patients...");
  const patientPassword = process.env.SEED_PATIENT_PASSWORD || "Patient@123";
  const patients = [];
  const careCycle = ["active", "active", "active", "follow_up_required", "completed", "active", "follow_up_required", "archived"];
  for (let i = 0; i < patientNames.length; i += 1) {
    const assigned = [doctors[i % doctors.length]._id];
    if (i % 3 === 0) assigned.push(doctors[(i + 5) % doctors.length]._id);
    const dobYear = 1955 + ((i * 7) % 50);
    const dobMonth = (i % 12) + 1;
    const dobDay = (i % 27) + 1;
    const patient = await createAuthAccount({
      fullName: patientNames[i],
      email: `patient${i + 1}@doctortracker.com`,
      password: patientPassword,
      phone: `+880 1811-55${String(2000 + i).slice(-4)}`,
      avatar: "",
      role: "patient",
    });
    patient.status = i === 27 ? "suspended" : i === 28 ? "pending" : "active";
    patient.patientProfile = {
      dateOfBirth: new Date(Date.UTC(dobYear, dobMonth - 1, dobDay)),
      gender: i % 2 === 0 ? "female" : "male",
      condition: patientConditions[i % patientConditions.length],
      assignedDoctorIds: assigned,
      careStatus: careCycle[i % careCycle.length],
    };
    await patient.save();
    await User.collection.updateOne(
      { _id: patient._id },
      { $set: { createdAt: daysAgo(Math.max(1, 160 - i * 5)), updatedAt: daysAgo(Math.max(1, 30 - i)) } }
    );
    patients.push(patient);
  }

  console.log("[seed] creating categories...");
  const categories = [];
  for (const category of categoriesSeed) {
    categories.push(
      await Category.create({
        name: category.name,
        slug: slugify(category.name),
        description: category.description,
        status: "active",
      })
    );
  }
  const categoryBySlug = new Map(categories.map((c) => [c.slug, c]));

  const articleSeeds = buildSpecialtyArticles();
  console.log(`[seed] creating ${articleSeeds.length} specialty-aligned articles (4-6 per doctor)...`);
  const articles = [];
  for (let i = 0; i < articleSeeds.length; i += 1) {
    const seedArticle = articleSeeds[i];
    const authorDoctor = doctors[seedArticle.authorIndex];
    const category = categoryBySlug.get(slugify(seedArticle.category)) || categories[0];
    const createdDays = Math.max(2, 95 - Math.floor((i * 90) / articleSeeds.length));
    const created = daysAgo(createdDays);
    const article = await Article.create({
      authorId: authorDoctor._id,
      title: seedArticle.title,
      slug: `${slugify(seedArticle.title)}-${i + 1}`,
      description: seedArticle.desc,
      coverImage: seedArticle.coverImage,
      content: articleContent(seedArticle, authorDoctor),
      categoryId: category._id,
      status: seedArticle.status,
      submittedAt: ["pending", "published", "rejected", "unpublished"].includes(seedArticle.status) ? created : undefined,
      publishedAt: seedArticle.status === "published" ? daysAgo(Math.max(1, createdDays - 1)) : undefined,
      reviewedBy: ["published", "rejected", "unpublished"].includes(seedArticle.status) ? admin._id : undefined,
      reviewedAt: ["published", "rejected", "unpublished"].includes(seedArticle.status) ? daysAgo(Math.max(1, createdDays - 1)) : undefined,
      reviewNote: seedArticle.status === "rejected" ? "Please add clearer follow-up guidance and citations before resubmitting." : "",
      views: seedArticle.status === "published" ? 65 + ((i * 43) % 520) : 0,
    });
    await Article.collection.updateOne(
      { _id: article._id },
      { $set: { createdAt: created, updatedAt: daysAgo(Math.max(1, createdDays - 1)) } }
    );
    articles.push(article);
  }

  console.log("[seed] creating follow relationships...");
  const followSet = new Set();
  const followDocs = [];
  for (let i = 0; i < 65; i += 1) {
    const patient = patients[i % patients.length];
    const doctor = doctors[(i * 5 + 1) % doctors.length];
    const key = `${patient._id}-${doctor._id}`;
    if (followSet.has(key)) continue;
    followSet.add(key);
    followDocs.push({
      patientId: patient._id,
      doctorId: doctor._id,
      createdAt: daysAgo((i % 45) + 1),
    });
  }
  await Follow.collection.insertMany(followDocs);

  console.log("[seed] creating care status history...");
  const historyDocs = [];
  for (let i = 0; i < patients.length && historyDocs.length < 15; i += 1) {
    const patient = patients[i];
    const status = patient.patientProfile.careStatus;
    if (status === "active") continue;
    historyDocs.push({
      patientId: patient._id,
      changedBy: patient.patientProfile.assignedDoctorIds[0] || admin._id,
      oldStatus: "active",
      newStatus: status,
      note:
        status === "follow_up_required"
          ? "Follow-up review recommended at the next clinic visit."
          : status === "completed"
            ? "Care plan completed; routine monitoring continues."
            : "Record archived after care review.",
      createdAt: daysAgo((i % 20) + 1),
    });
  }
  while (historyDocs.length < 15) {
    const patient = patients[historyDocs.length % patients.length];
    historyDocs.push({
      patientId: patient._id,
      changedBy: admin._id,
      oldStatus: "active",
      newStatus: "follow_up_required",
      note: "Follow-up required after routine review.",
      createdAt: daysAgo((historyDocs.length % 25) + 2),
    });
  }
  await CareStatusHistory.collection.insertMany(historyDocs);

  console.log("[seed] creating activity log...");
  const activityTemplates = [
    { action: "DOCTOR_CREATED", targetType: "user", role: "admin", text: "Created a new doctor account" },
    { action: "PATIENT_CREATED", targetType: "user", role: "admin", text: "Added a new patient record" },
    { action: "PATIENT_ASSIGNED", targetType: "user", role: "admin", text: "Assigned a patient to a doctor" },
    { action: "PATIENT_STATUS_UPDATED", targetType: "user", role: "doctor", text: "Updated a patient's care status" },
    { action: "ARTICLE_SUBMITTED", targetType: "article", role: "doctor", text: "Submitted an article for review" },
    { action: "ARTICLE_APPROVED", targetType: "article", role: "admin", text: "Approved and published an article" },
    { action: "ARTICLE_REJECTED", targetType: "article", role: "admin", text: "Rejected an article with review notes" },
    { action: "DOCTOR_FOLLOWED", targetType: "user", role: "patient", text: "Followed a doctor" },
    { action: "ACCOUNT_SUSPENDED", targetType: "user", role: "admin", text: "Suspended an account" },
  ];
  const activityDocs = [];
  for (let i = 0; i < 40; i += 1) {
    const template = activityTemplates[i % activityTemplates.length];
    const actor =
      template.role === "admin" ? admin : template.role === "doctor" ? doctors[i % doctors.length] : patients[i % patients.length];
    const target =
      template.targetType === "article" ? articles[i % articles.length] : i % 2 === 0 ? patients[i % patients.length] : doctors[i % doctors.length];
    activityDocs.push({
      actorId: actor._id,
      actorRole: template.role,
      action: template.action,
      targetType: template.targetType,
      targetId: target._id,
      description: `${actor.fullName} — ${template.text}`,
      createdAt: daysAgo((i % 35) + 1),
    });
  }
  await Activity.collection.insertMany(activityDocs);

  console.log("[seed] syncing indexes...");
  await Promise.all([
    User.syncIndexes(),
    Category.syncIndexes(),
    Article.syncIndexes(),
    Follow.syncIndexes(),
    Activity.syncIndexes(),
    CareStatusHistory.syncIndexes(),
  ]);

  console.log(
    `[seed] done: ${doctors.length} doctors, ${patients.length} patients, ${categories.length} categories, ${articles.length} articles, ${followDocs.length} follows, ${activityDocs.length} activities, ${historyDocs.length} histories.`
  );
}

seed()
  .catch((error) => {
    console.error("[seed] failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectAuthDatabase();
    await disconnectDatabase();
  });
