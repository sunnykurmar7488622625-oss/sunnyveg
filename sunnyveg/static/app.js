const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];

const data = {
  vegetables:["Onion","Tomato","Green Chilli","Potato"],
  batches:[
    {id:"BAT-2026-014",vegetable:"Onion",quantity:240,supplier:"Shree Farm Co.",grade:"Grade A",status:"Inspected",location:"Nasik"},
    {id:"BAT-2026-013",vegetable:"Tomato",quantity:180,supplier:"Green Valley",grade:"Grade B",status:"Inspected",location:"Pune"},
    {id:"BAT-2026-012",vegetable:"Green Chilli",quantity:95,supplier:"Mitra Produce",grade:"Grade C",status:"Review",location:"Nashik"},
    {id:"BAT-2026-011",vegetable:"Onion",quantity:320,supplier:"Deccan Farms",grade:"Grade A",status:"Inspected",location:"Solapur"},
    {id:"BAT-2026-010",vegetable:"Tomato",quantity:210,supplier:"Horizon Orchards",grade:"Grade B",status:"Pending",location:"Satara"},
    {id:"BAT-2026-009",vegetable:"Potato",quantity:275,supplier:"Kisan Growers",grade:"Grade B",status:"Inspected",location:"Ahmednagar"}
  ],
  inspections:[],
  storage:[
    {batch:"BAT-2026-014",vegetable:"Onion",unit:"Cold Store A",capacity:"72%",temp:12,humidity:68,quality:94,risk:"Low",days:[94,92,90,87,84]},
    {batch:"BAT-2026-013",vegetable:"Tomato",unit:"Produce Room B",capacity:"64%",temp:16,humidity:82,quality:82,risk:"Medium",days:[82,79,74,69,63]},
    {batch:"BAT-2026-012",vegetable:"Green Chilli",unit:"Cold Store C",capacity:"88%",temp:18,humidity:76,quality:68,risk:"High",days:[68,63,58,51,46]},
    {batch:"BAT-2026-009",vegetable:"Potato",unit:"Ventilated Store D",capacity:"51%",temp:9,humidity:72,quality:84,risk:"Low",days:[84,83,81,79,77]}
  ],
  defects:{Rotten:18,Damaged:14,"Sprouted / shrivelled":11,Discolored:9,Cracked:7,Undersized:5},
  notifications:[
    {title:"High defect percentage detected",detail:"Green Chilli batch BAT-2026-012 requires review",severity:"Critical",category:"quality",read:false},
    {title:"Storage quality deterioration",detail:"Tomato batch BAT-2026-013 decreased since day 2",severity:"Warning",category:"storage",read:false},
    {title:"Inspection completed",detail:"Onion batch BAT-2026-014 graded A",severity:"Informational",category:"inspection",read:true},
    {title:"Pre-dispatch verification pending",detail:"Tomato batch BAT-2026-013 is waiting for buyer review",severity:"Warning",category:"verification",read:false}
  ]
};

const chartColors={green:"#E87524",sage:"#F5C18E",gold:"#D69A27",terra:"#D84A43",pale:"#FCE7D4"};
const charts=[];
let liveDashboardMetrics=null;
let liveDataError="Live inspection data is loading";
let liveRefreshInProgress=false;
let qrPreviewUrl=null;
const uploadedDataset=[];
const storageInspectionLinks=[];
const storageDangerStates={};
const disputeRecords=[
  {id:"DSP-2026-008",batch:"BAT-2026-012",inspection:"INSP-1046",vegetable:"Green Chilli",buyer:"Metro Foods",seller:"Mitra Produce",status:"Open",reason:"Buyer requested review of defect share"},
  {id:"DSP-2026-006",batch:"BAT-2026-010",inspection:"INSP-1044",vegetable:"Tomato",buyer:"FreshCart Traders",seller:"Horizon Orchards",status:"Under review",reason:"Grade alignment before dispatch"},
  {id:"DSP-2026-004",batch:"BAT-2026-008",inspection:"INSP-1038",vegetable:"Onion",buyer:"AgriMarket Buyer",seller:"Shree Farm Co.",status:"Resolved",reason:"Pre-dispatch quality evidence accepted"}
];
const verificationRecords=[
  {batch:"BAT-2026-014",vegetable:"Onion",seller:"Shree Farm Co.",buyer:"AgriMarket Buyer",status:"Verified",grade:"Grade A",inspector:"Arjun Rao"},
  {batch:"BAT-2026-013",vegetable:"Tomato",seller:"Green Valley",buyer:"FreshCart Traders",status:"Pending",grade:"Grade B",inspector:"Maya Shah"},
  {batch:"BAT-2026-012",vegetable:"Green Chilli",seller:"Mitra Produce",buyer:"Metro Foods",status:"Rejected",grade:"Grade C",inspector:"Arjun Rao"}
];
const referenceDefects={
  Onion:["Rotten","Black Mold","Sprouting","Soft Rot","Physical Damage","Neck Rot"],
  Tomato:["Rotten","Cracks","Black Spots","Bruising","Mold","Shriveling"],
  "Green Chilli":["Black Spots","Yellowing","Shriveling","Tip Rot","Physical Damage","Fungal Infection"],
  Potato:["Rotten","Green Discoloration","Sprouting","Cuts","Bruising","Surface Damage"]
};

function localData(){
  try{
    const saved=localStorage.getItem("vegai-batches");
    if(saved) data.batches=JSON.parse(saved);
    const savedStorageInspectionLinks=localStorage.getItem("vegai-storage-inspection-links");
    if(savedStorageInspectionLinks){
      const parsed=JSON.parse(savedStorageInspectionLinks);
      if(Array.isArray(parsed)){
        const validLinks=parsed.filter(link=>link&&typeof link.batch==="string"&&typeof link.inspectionId==="string"&&typeof link.linkedAt==="string");
        storageInspectionLinks.splice(0,storageInspectionLinks.length,...validLinks);
      }
    }
    const savedStorageDangerStates=localStorage.getItem("vegai-storage-danger-states");
    if(savedStorageDangerStates){
      const parsed=JSON.parse(savedStorageDangerStates);
      if(parsed&&typeof parsed==="object"&&!Array.isArray(parsed)){
        Object.entries(parsed).forEach(([batch,isDangerous])=>{
          if(typeof isDangerous==="boolean")storageDangerStates[batch]=isDangerous;
        });
      }
    }
    const savedAlerts=localStorage.getItem("vegai-alerts");
    if(savedAlerts){
      const parsed=JSON.parse(savedAlerts);
      if(Array.isArray(parsed))data.notifications=parsed;
    }
    const savedProfile=localStorage.getItem("vegai-profile");
    if(savedProfile){
      const profile=JSON.parse(savedProfile);
      if(profile.name){
        const form=$("#profileForm");
        if(form){
          form.elements.name.value=profile.name;
          if(profile.email)form.elements.email.value=profile.email;
          if(profile.phone)form.elements.phone.value=profile.phone;
          if(profile.role)form.elements.role.value=profile.role;
          if(profile.organization)form.elements.organization.value=profile.organization;
        }
        $(".profile strong").textContent=profile.name;
        $(".profile span").textContent=profile.role||"User";
        profilePhotoData=isStoredProfilePhoto(profile.photo)?profile.photo:null;
        renderProfileAvatars(profile.name);
      }
    }
    const savedSettings=localStorage.getItem("vegai-settings");
    if(savedSettings){
      const settings=JSON.parse(savedSettings);
      $$("#settings-view input[type='checkbox']").forEach((input,index)=>{const saved=settings.find(item=>item.index===index);if(saved)input.checked=saved.enabled});
    }
    const savedVerifications=localStorage.getItem("vegai-verifications");
    if(savedVerifications){
      const parsed=JSON.parse(savedVerifications);
      if(Array.isArray(parsed))verificationRecords.splice(0,verificationRecords.length,...parsed);
    }
    const savedDisputes=localStorage.getItem("vegai-disputes");
    if(savedDisputes){
      const parsed=JSON.parse(savedDisputes);
      if(Array.isArray(parsed))disputeRecords.splice(0,disputeRecords.length,...parsed);
    }
  }catch(error){
    toast("Saved demo data could not be loaded from browser storage");
  }
}
function saveData(){
  return persistDemoData("vegai-batches",data.batches,"Could not save batch changes to browser storage");
}
function persistDemoData(key,value,errorMessage){
  try{localStorage.setItem(key,JSON.stringify(value));return true}
  catch(error){toast(errorMessage);return false}
}
function gradeClass(grade){return grade==="Grade A"?"grade-a":grade==="Grade B"?"grade-b":"grade-c"}
function statusClass(status){
  const value=String(status||"").toLowerCase();
  if(value==="inspected"||value==="completed")return "status-inspected";
  if(value==="pending"||value==="uploaded"||value==="processing")return "status-pending";
  return "status-review";
}
function inspectionDefectRate(record){
  if(Number.isFinite(record.defect_percentage))return record.defect_percentage;
  return Number.isFinite(record.defects)?record.defects:null;
}
function initials(value){return value.split(" ").map(w=>w[0]).join("").slice(0,2)}
function isStoredProfilePhoto(value){return typeof value==="string"&&/^data:image\/(?:jpeg|png|webp);base64,/i.test(value)&&value.length<=1000000}
function renderProfileAvatars(name){
  const displayName=String(name||"User");
  [$(".avatar"),$("#profilePhotoPreview")].filter(Boolean).forEach(avatar=>{
    avatar.replaceChildren();
    avatar.classList.toggle("has-photo",Boolean(profilePhotoData));
    if(profilePhotoData){
      const image=document.createElement("img");
      image.src=profilePhotoData;
      image.alt="";
      avatar.append(image);
    }else{
      avatar.textContent=initials(displayName);
    }
    avatar.setAttribute("role","img");
    avatar.setAttribute("aria-label",`Profile picture for ${displayName}`);
  });
}
function readProfilePhoto(file){
  if(!file.type.startsWith("image/")){toast("Choose a valid image file");return}
  if(file.size>5*1024*1024){toast("Profile photo must be 5 MB or smaller");return}
  const reader=new FileReader();
  reader.onload=()=>{
    if(typeof reader.result!=="string"){toast("Could not read the selected profile photo");return}
    const image=new Image();
    image.onload=()=>{
      const cropSize=Math.min(image.naturalWidth,image.naturalHeight);
      if(!cropSize){toast("Selected profile photo is empty");return}
      const size=256;
      const canvas=document.createElement("canvas");
      canvas.width=size;canvas.height=size;
      const context=canvas.getContext("2d");
      if(!context){toast("Could not prepare the profile photo");return}
      context.drawImage(image,(image.naturalWidth-cropSize)/2,(image.naturalHeight-cropSize)/2,cropSize,cropSize,0,0,size,size);
      try{
        profilePhotoData=canvas.toDataURL("image/jpeg",.82);
        renderProfileAvatars($("#profileForm").elements.name.value);
        toast("Photo preview updated. Save profile to keep it.");
      }catch(error){
        toast("Could not prepare the profile photo");
      }
    };
    image.onerror=()=>toast("Could not open the selected profile photo");
    image.src=reader.result;
  };
  reader.onerror=()=>toast("Could not read the selected profile photo");
  reader.readAsDataURL(file);
}
function toast(message){const t=$("#toast");$("span",t).textContent=message;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),2200)}

function metricCard(icon,label,value,change){
  return `<div class="metric-card"><div class="metric-top"><div class="metric-icon"><i data-lucide="${icon}"></i></div><span class="metric-change">${escapeHtml(change)}</span></div><strong>${escapeHtml(value)}</strong><p>${escapeHtml(label)}</p></div>`;
}
function destroyCharts(){while(charts.length)charts.pop().destroy()}
function chartConfig(ctx,config){const chart=new Chart(ctx,config);charts.push(chart);return chart}

function renderOverview(){
  destroyCharts();
  const metrics=liveDashboardMetrics;
  const gradeCounts=metrics?.grade_counts||{};
  const gradeTotal=Object.values(gradeCounts).reduce((sum,value)=>sum+Number(value||0),0);
  const gradePercentage=grade=>gradeTotal?`${Math.round((Number(gradeCounts[grade]||0)/gradeTotal)*100)}%`:"Unavailable";
  const liveBadge=liveDataError?"Live data unavailable":"Live SQLite records";
  $("#gradeCenter").textContent=metrics?.average_quality_score??"Unavailable";
  const latestInspection=data.inspections.find(row=>row.status==="completed")||data.inspections[0]||null;
  const latestMetrics=latestInspection?.metrics||{};
  const latestScore=latestMetrics.quality_score;
  const hasLatestScore=typeof latestScore==="number"&&Number.isFinite(latestScore);
  const latestGrade=latestInspection?.quality_grade||"Unavailable";
  const latestDetections=(latestInspection?.images||[]).flatMap(image=>image.detections||[]);
  const latestImageReports=latestInspection?.inspection_report?.image_reports||[];
  const hasUnsupportedVisualImages=latestImageReports.some(imageReport=>imageReport.vegetable_type==="Unknown");
  const latestVisualObservations=latestImageReports
    .flatMap(imageReport=>imageReport.observations||[]);
  const defectCounts=new Map();
  latestDetections.filter(item=>item.class_type==="defect").forEach(item=>{
    defectCounts.set(item.class_name,(defectCounts.get(item.class_name)||0)+1);
  });
  const visualObservationCounts=new Map();
  latestVisualObservations.forEach(observation=>{
    const key=`${observation.label} · ${observation.status}`;
    visualObservationCounts.set(key,(visualObservationCounts.get(key)||0)+1);
  });
  const reportTitle=latestInspection
    ?latestInspection.metadata?.batch_id||latestInspection.inspection_id
    :"No completed inspection";
  $("#overviewReportTitle").textContent=reportTitle;
  $("#overviewReportStatus").textContent=latestInspection?.status||"No saved inspections";
  if(latestInspection?.inspection_report&&hasLatestScore){
    const visualScore=Math.max(0,Math.min(100,latestScore));
    $("#overviewReportScore").textContent=`${latestScore}%`;
    $("#overviewReportScoreLabel").textContent="Characteristic-weighted score";
    $("#overviewQualityRing").style.background=`conic-gradient(#2f9658 0 ${visualScore}%,#e9eee9 ${visualScore}% 100%)`;
    $("#overviewQualityRing").setAttribute("aria-label",`Characteristic-weighted quality score ${latestScore} percent; human review required`);
  }else if(latestInspection?.inspection_report){
    $("#overviewReportScore").textContent=String(latestVisualObservations.length);
    $("#overviewReportScoreLabel").textContent="AI notes";
    $("#overviewQualityRing").style.background=latestVisualObservations.length
      ?"conic-gradient(#e87524 0 100%)"
      :"conic-gradient(#e9eee9 0 100%)";
    $("#overviewQualityRing").setAttribute("aria-label",`${latestVisualObservations.length} AI observation notes; human review required`);
  }else{
    $("#overviewReportScore").textContent=hasLatestScore?`${latestScore}%`:"Unavailable";
    $("#overviewReportScoreLabel").textContent="quality score";
    $("#overviewQualityRing").style.background=hasLatestScore
      ?`conic-gradient(#2f9658 0 ${Math.max(0,Math.min(100,latestScore))}%,#e9eee9 ${Math.max(0,Math.min(100,latestScore))}% 100%)`
      :"conic-gradient(#e9eee9 0 100%)";
    $("#overviewQualityRing").setAttribute("aria-label",hasLatestScore?`Configured quality score ${latestScore} percent`:"Quality score unavailable");
  }
  $("#overviewReportGrade").textContent=latestGrade;
  $("#overviewReportGrade").className=`grade-badge ${["Grade A","Grade B","Grade C","Grade D"].includes(latestGrade)?gradeClass(latestGrade):""}`;
  const topDefects=[...defectCounts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,3);
  const topVisualObservations=[...visualObservationCounts.entries()].slice(0,3);
  $("#overviewReportDefects").innerHTML=latestInspection?.inspection_report
    ?topVisualObservations.map(([label,count],index)=>`<div class="overview-defect-item"><i class="${["rotten","damaged","other"][index]}"></i><span>${escapeHtml(label)}</span><strong>${count}</strong></div>`).join("")||(hasUnsupportedVisualImages
      ?'<p class="section-note">No supported vegetable was identified in the uploaded images; no produce-condition assessment was made.</p>'
      :'<p class="section-note">No surface observations were returned; this does not prove the produce is defect-free.</p>')
    :topDefects.map(([name,count],index)=>`<div class="overview-defect-item"><i class="${["rotten","damaged","other"][index]}"></i><span>${escapeHtml(name)}</span><strong>${count}</strong></div>`).join("")||'<p class="section-note">No mapped defect detections in the latest saved inspection.</p>';
  $("#overviewReportDefectNote").textContent=latestInspection?.inspection_report
    ?hasUnsupportedVisualImages
      ?"Upload a clear photo of Onion, Tomato, or Green Chilli to receive a produce-condition assessment."
      :"Gemini visual notes are not calibrated defect counts; human review is required."
    :latestMetrics.defect_area_percentage===null||latestMetrics.defect_area_percentage===undefined
      ?"Counts are model detections; defect area requires usable segmentation masks."
      :`Latest mask-based defect area: ${latestMetrics.defect_area_percentage}%.`;
  const overviewGradeValues=["Grade A","Grade B","Grade C","Grade D"].map(grade=>Number(gradeCounts[grade]||0));
  const configuredGradeTotal=overviewGradeValues.reduce((sum,value)=>sum+value,0);
  const gradeShares=overviewGradeValues.map(value=>configuredGradeTotal?Math.round(value/configuredGradeTotal*100):0);
  const gradeColors=["#2f9658","#d6a53c","#d96454"];
  let gradeOffset=0;
  const gradeSegments=gradeShares.map((share,index)=>{
    const start=gradeOffset;
    gradeOffset+=share;
    return `${gradeColors[index]} ${start}% ${gradeOffset}%`;
  });
  $("#overviewGradeDonut").style.background=configuredGradeTotal
    ?`conic-gradient(${gradeSegments.join(",")})`
    :"conic-gradient(#e9eee9 0 100%)";
  $("#overviewGradeDonut").setAttribute("aria-label",configuredGradeTotal?`Configured grade distribution: ${gradeShares.map((share,index)=>`Grade ${String.fromCharCode(65+index)} ${share}%`).join(", ")}`:"No configured grade data");
  const largestGrade=gradeShares.indexOf(Math.max(...gradeShares));
  $("#overviewGradeShare").textContent=configuredGradeTotal?`${gradeShares[largestGrade]}%`:"Unavailable";
  $("#overviewGradeShareLabel").textContent=configuredGradeTotal?["Grade A","Grade B","Grade C","Grade D"][largestGrade]:"Grade mix";
  $("#overviewGradeLegend").innerHTML=["Grade A","Grade B","Grade C","Grade D"].map((grade,index)=>`<div><i class="grade-${String.fromCharCode(97+index)}-dot"></i><span>${grade}</span><strong>${configuredGradeTotal?`${gradeShares[index]}%`:"Unavailable"}</strong></div>`).join("");
  $("#overviewMetrics").innerHTML=[
    metricCard("clipboard-check","Total inspections",metrics?.total_inspections??"—",liveBadge),
    metricCard("boxes","Recorded batches",metrics?.total_batches??"Unavailable","Inspection records only"),
    metricCard("image","Images analysed",metrics?.total_images_analyzed??"Unavailable",`${metrics?.completed_inspections??0} completed inspections`),
    metricCard("clipboard-check","Pending human reviews",metrics?.pending_human_reviews??"Unavailable","Completed reports awaiting review"),
    metricCard(
      "scan-line",
      typeof metrics?.total_detected_defects==="number"?"Detected defects":"AI visual observations",
      typeof metrics?.total_detected_defects==="number"
        ?metrics.total_detected_defects
        :metrics?.total_visual_observations??"Unavailable",
      typeof metrics?.total_detected_defects==="number"
        ?"Configured detector output only"
        :`${metrics?.visual_inspections??0} Gemini inspections; not a defect count`
    ),
    metricCard("badge-check","Average quality score",metrics?.average_quality_score??"Unavailable","Based on AI observation coverage"),
    metricCard("badge-check","Grade A distribution",gradePercentage("Grade A"),"Configured grades only"),
    metricCard("chart-no-axes-column-increasing","Grade B distribution",gradePercentage("Grade B"),"Configured grades only"),
    metricCard("triangle-alert","Grade C distribution",gradePercentage("Grade C"),"Configured grades only")
  ].join("");
  const scoredInspections=data.inspections.filter(row=>{
    const score=row.metrics?.quality_score??row.score;
    return typeof score==="number"&&Number.isFinite(score);
  }).slice(0,12).reverse();
  chartConfig($("#qualityTrendChart"),{type:"line",data:{labels:scoredInspections.map(row=>new Date(row.created_at||row.inspection_timestamp||row.date).toLocaleDateString()),datasets:[{label:"Recorded quality score",data:scoredInspections.map(row=>row.metrics?.quality_score??row.score),borderColor:chartColors.green,backgroundColor:"rgba(39,103,73,.08)",fill:true,tension:.35,borderWidth:2,pointRadius:3}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{position:"bottom",labels:{boxWidth:8,usePointStyle:true,font:{size:10}}}},scales:{y:{beginAtZero:false,min:0,max:100,grid:{color:"#edf0ed"},ticks:{font:{size:10}}},x:{grid:{display:false},ticks:{font:{size:10}}}}}});
  const gradeValues=["Grade A","Grade B","Grade C","Grade D"].map(grade=>Number(gradeCounts[grade]||0));
  chartConfig($("#gradeChart"),{type:"doughnut",data:{labels:["Grade A","Grade B","Grade C","Grade D"],datasets:[{data:gradeValues,backgroundColor:[chartColors.green,chartColors.gold,chartColors.terra,"#7a5c4f"],borderWidth:0,hoverOffset:3}]},options:{cutout:"76%",responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}}}});
  $("#gradeLegend").innerHTML=[["Grade A",chartColors.green],["Grade B",chartColors.gold],["Grade C",chartColors.terra]].map(([label,color])=>`<div class="legend-row"><span class="legend-dot" style="background:${color}"></span><span>${label}</span><strong>${gradePercentage(label)}</strong></div>`).join("");
  $("#recentInspections").innerHTML=data.inspections.slice(0,4).map(row=>`<tr><td><button class="text-button" data-inspection="${escapeHtml(row.inspection_id||row.id)}">${escapeHtml(row.inspection_id||row.id)}</button></td><td>${escapeHtml(row.metadata?.batch_id||row.batch_id||"—")}</td><td>${escapeHtml(row.vegetable||row.detected_vegetable||"Not classified")}</td><td>${inspectionImageCount(row)}</td><td>${inspectionObservationCount(row)}</td><td>${escapeHtml(reviewStatusLabel(inspectionReviewStatus(row)))}</td></tr>`).join("")||'<tr><td colspan="6">No live inspections are stored yet.</td></tr>';
  $("#riskList").innerHTML='<p class="section-note">Live storage sensor readings are not connected.</p>';
  const recentBatches=new Map();
  data.inspections.forEach(row=>{
    const batchId=row.metadata?.batch_id||row.batch_id;
    if(batchId&&!recentBatches.has(batchId))recentBatches.set(batchId,row);
  });
  $("#overviewBatches").innerHTML=[...recentBatches.entries()].slice(0,4).map(([batchId,row])=>{
    const grade=row.quality_grade||"Unavailable";
    const gradeStyle=["Grade A","Grade B","Grade C","Grade D"].includes(grade)?gradeClass(grade):"";
    return `<tr><td><button class="text-button" data-inspection="${escapeHtml(row.inspection_id)}">${escapeHtml(batchId)}</button></td><td>${escapeHtml(row.vegetable||row.detected_vegetable||"Not classified")}</td><td>${escapeHtml(row.metadata?.quantity??"Unavailable")} kg</td><td><span class="grade-badge ${gradeStyle}">${escapeHtml(grade)}</span></td></tr>`;
  }).join("")||'<tr><td colspan="4">No inspected batches are stored yet.</td></tr>';
  const vegetableSummary=metrics?.vegetable_summary||[];
  $("#overviewVegetables").innerHTML=vegetableSummary.map(item=>`<tr><td>${escapeHtml(item.vegetable_type)}</td><td>${escapeHtml(item.inspection_count)}</td><td>${escapeHtml(item.images_analyzed)}</td><td>${escapeHtml(item.visual_observations)}</td></tr>`).join("")||'<tr><td colspan="4">No completed vegetable inspections are stored yet.</td></tr>';
  const pendingReviews=data.inspections.filter(row=>row.status==="completed"&&inspectionReviewStatus(row)==="pending").slice(0,5);
  $("#pendingVerificationPreview").innerHTML=pendingReviews.map(row=>`<div class="risk-row"><span class="risk-icon"><i data-lucide="clipboard-check"></i></span><div><strong>${escapeHtml(row.vegetable||row.detected_vegetable||"Vegetable not identified")}</strong><span>${escapeHtml(row.inspection_id)} · Batch ${escapeHtml(row.metadata?.batch_id||row.batch_id||"—")} · ${inspectionObservationCount(row)} visual observations</span></div><div><button class="text-button" data-inspection="${escapeHtml(row.inspection_id)}">Open report</button><button class="text-button" type="button" data-mark-reviewed="${escapeHtml(row.inspection_id)}">Mark reviewed</button></div></div>`).join("")||'<p class="section-note">No completed inspections are currently awaiting human review.</p>';
  const banner=$("#dashboard-view .demo-banner");
  if(banner){
    $("span",banner).textContent=liveDataError?"Live inspection data":"SQLite-backed inspection data";
    $("small",banner).textContent=liveDataError||"Only saved inspection records and configured model outputs are included.";
  }
  lucide.createIcons();
}

let currentInspectionResult=null;
let profilePhotoData=null;
const photoSlotCount=5;
let photoSamples=Array(photoSlotCount).fill(null);
let activePhotoIndex=0;
let preferredVegetable=null;
let activeMobilePairing=null;
let mobilePairingPolling=null;
let mobilePairingSocket=null;
let mobilePairingQrUrl=null;

function capturedPhotoCount(){
  return photoSamples.filter(Boolean).length;
}
function requiredPhotoCount(){
  return $("#inspectionMode").value==="individual"?photoSlotCount:1;
}
function updateInspectionLocation(){
  const individual=$("#inspectionMode").value==="individual";
  $("#inspectionLocationLabel").textContent=individual?"Individual / farm location":"Procurement centre location";
  const location=$("#inspectionLocation");
  if(location.dataset.userEdited!=="true")location.value="";
}
function renderPhotoSlots(){
  const count=capturedPhotoCount();
  $("#photoGalleryGrid").innerHTML=photoSamples.map((photo,index)=>{
    return `<button type="button" class="photo-slot ${activePhotoIndex===index?"active":""} ${photo?"captured":""}" data-photo-slot="${index}" aria-label="${photo?"Replace":"Add"} photo ${index+1}">
      <span class="photo-slot-thumbnail">${photo?`<img src="${photo.dataUrl}" alt="Photo ${index+1}">`:'<i data-lucide="plus"></i>'}</span>
      ${photo?'<span class="photo-slot-check"><i data-lucide="check"></i></span>':""}
    </button>`;
  }).join("");
  const activePhoto=photoSamples[activePhotoIndex];
  $("#uploadPrompt").textContent=activePhoto?`Photo ${activePhotoIndex+1} selected`:`Add photo ${activePhotoIndex+1}`;
  $("#previewWrap").hidden=!activePhoto;
  $("#uploadEmpty").hidden=Boolean(activePhoto);
  if(activePhoto)$("#imagePreview").src=activePhoto.dataUrl;
  $("#removeButton").hidden=!activePhoto;
  $("#replaceButton").hidden=!activePhoto;
  $("#retakeButton").hidden=!activePhoto;
  updatePhotoWorkflow(count);
  lucide.createIcons();
}
function selectPhotoSlot(index){
  if(index<0||index>=photoSlotCount)return;
  activePhotoIndex=index;
  $("#analysisResult").hidden=true;
  $("#inspectionReferencePanel").hidden=true;
  currentInspectionResult=null;
  renderPhotoSlots();
}
function updatePhotoWorkflow(count=capturedPhotoCount()){
  const required=requiredPhotoCount();
  const ready=count>=required;
  const mode=$("#inspectionMode").value;
  const detailsReady=!$("#inspectionForm").querySelector(":invalid");
  $("#photoProgress").textContent=mode==="individual"?`${count} / 5 photos added`:`${count} / 5 photos added · 1 required`;
  const photoGuide=mode==="individual"
    ?`Add five produce photos. ${ready?"All five photos are ready for inspection.":`Add ${required-count} more ${required-count===1?"photo":"photos"} to unlock analysis.`}`
    :"Batch mode needs one photo to run. Add up to five photos for this inspection.";
  $("#photoGuide").textContent=ready&&!detailsReady
    ?`${photoGuide} Complete all required details. Click Start inspection to highlight the first missing field.`
    :photoGuide;
  $("#runInspectionButton").hidden=false;
  $("#runInspectionButton").disabled=!ready;
  $("#runInspectionLabel").textContent="Start inspection";
}
function refreshInspectionState(){
  const photos=photoSamples.filter(Boolean);
  if(!photos.length){
    $("#identificationCard").hidden=true;
    updatePhotoWorkflow();
    return;
  }
  $("#identificationCard").hidden=false;
  $("#identifiedVegetable").textContent="Waiting for model output";
  $("#identificationConfidence").textContent="No vegetable or defect labels are inferred in the browser.";
  updatePhotoWorkflow();
}
function setSelectedImage(dataUrl,file){
  const replacing=Boolean(photoSamples[activePhotoIndex]);
  photoSamples[activePhotoIndex]={dataUrl,name:file.name,size:file.size,type:file.type,slot:activePhotoIndex};
  if(!replacing){
    const nextEmptySlot=photoSamples.findIndex(photo=>!photo);
    if(nextEmptySlot!==-1)activePhotoIndex=nextEmptySlot;
  }
  $("#cameraStream").hidden=true;
  $("#cameraCapture").hidden=true;
  $("#analysisResult").hidden=true;
  $("#inspectionReferencePanel").hidden=true;
  currentInspectionResult=null;
  refreshInspectionState();
  renderPhotoSlots();
}
function stopMobilePairingUpdates(){
  if(mobilePairingPolling){clearInterval(mobilePairingPolling);mobilePairingPolling=null}
  if(mobilePairingSocket){mobilePairingSocket.close();mobilePairingSocket=null}
}
async function clearMobilePairing(cancelServer=true,showError=false){
  const pairing=activeMobilePairing;
  stopMobilePairingUpdates();
  activeMobilePairing=null;
  if(mobilePairingQrUrl){URL.revokeObjectURL(mobilePairingQrUrl);mobilePairingQrUrl=null}
  const panel=$("#mobilePairingPanel");
  if(panel)panel.hidden=true;
  const pairingQr=$("#mobilePairingQr");
  if(pairingQr)pairingQr.removeAttribute("src");
  const pairingLink=$("#mobilePairingLink");
  if(pairingLink){pairingLink.removeAttribute("href");pairingLink.hidden=true}
  const copyLinkButton=$("#copyMobilePairingLinkButton");
  if(copyLinkButton)copyLinkButton.hidden=true;
  if(pairing&&cancelServer){
    try{
      const response=await fetch(`/api/mobile-pairings/${encodeURIComponent(pairing.pairingId)}`,{
        method:"DELETE",
        headers:{Authorization:`Bearer ${pairing.desktopToken}`}
      });
      if(!response.ok){
        const payload=await response.json().catch(()=>({}));
        throw new Error(payload.error?.message||`Request failed (${response.status})`);
      }
    }catch(error){
      if(showError)toast(`Mobile pairing cleanup failed: ${error.message}`);
      return false;
    }
  }
  return true;
}
function setMobilePairingState(title,detail,countText){
  $("#mobilePairingState").textContent=title;
  $("#mobilePairingDetail").textContent=detail;
  $("#mobilePairingCount").textContent=countText;
}
async function readBlobAsDataUrl(blob){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(new Error("Could not read the paired image"));
    reader.readAsDataURL(blob);
  });
}
async function loadMobilePairingImages(session,pairing){
  let added=false;
  for(const image of session.images||[]){
    if(pairing.loadedImageIds.has(image.image_id))continue;
    const slot=photoSamples.findIndex(photo=>!photo);
    if(slot===-1){
      $("#mobilePairingDetail").textContent="The five photo slots are full. Remove a photo to add the next phone capture.";
      break;
    }
    const response=await fetch(image.preview_url,{
      headers:{Authorization:`Bearer ${pairing.desktopToken}`}
    });
    if(!response.ok)throw new Error(`Could not load a paired photo (${response.status})`);
    const blob=await response.blob();
    const dataUrl=await readBlobAsDataUrl(blob);
    photoSamples[slot]={
      dataUrl,
      name:image.original_filename||"mobile-capture.jpg",
      size:image.size_bytes,
      type:blob.type||"image/jpeg",
      slot,
      pairingId:pairing.pairingId,
      remoteImageId:image.image_id
    };
    pairing.loadedImageIds.add(image.image_id);
    added=true;
  }
  if(added){
    const nextEmpty=photoSamples.findIndex(photo=>!photo);
    if(nextEmpty!==-1)activePhotoIndex=nextEmpty;
    refreshInspectionState();
    renderPhotoSlots();
  }
}
async function refreshMobilePairingStatus(){
  const pairing=activeMobilePairing;
  if(!pairing)return;
  try{
    const response=await apiRequest(`/api/mobile-pairings/${encodeURIComponent(pairing.pairingId)}`,{
      headers:{Authorization:`Bearer ${pairing.desktopToken}`}
    });
    if(activeMobilePairing!==pairing)return;
    const session=response.data;
    const count=(session.images||[]).length;
    if(session.status==="waiting"){
      const expiry=new Date(session.pairing_expires_at).toLocaleTimeString();
      setMobilePairingState("Waiting for your phone",`Scan this one-time QR code before ${expiry}. Pairing requires HTTPS.`,`${count} / ${pairing.maxImages} photos received`);
    }else if(session.status==="paired"){
      setMobilePairingState("Phone connected","Captures appear in the photo slots below. Review them, complete the inspection details, then start AI analysis.",`${count} / ${pairing.maxImages} photos received`);
    }else{
      setMobilePairingState("Pairing is no longer active","Start a new pairing to connect another phone.",`${count} / ${pairing.maxImages} photos received`);
      stopMobilePairingUpdates();
      return;
    }
    await loadMobilePairingImages(session,pairing);
  }catch(error){
    if(activeMobilePairing!==pairing)return;
    setMobilePairingState("Pairing link expired or disconnected",error.message, "Reconnect to continue");
    stopMobilePairingUpdates();
  }
}
function connectMobilePairingSocket(pairing){
  const protocol=window.location.protocol==="https:"?"wss:":"ws:";
  try{
    const socket=new WebSocket(`${protocol}//${window.location.host}/ws/mobile-pairings/${encodeURIComponent(pairing.pairingId)}`);
    mobilePairingSocket=socket;
    socket.addEventListener("open",()=>{
      if(activeMobilePairing===pairing){
        socket.send(JSON.stringify({type:"authenticate",desktop_token:pairing.desktopToken}));
      }
    });
    socket.addEventListener("message",event=>{
      if(activeMobilePairing!==pairing)return;
      try{
        const message=JSON.parse(event.data);
        if(message.type==="mobile_connected"||message.type==="image_added")refreshMobilePairingStatus();
      }catch(error){
        console.error("Could not read mobile pairing event",error);
      }
    });
  }catch(error){
    setMobilePairingState("Pairing active · status polling enabled",error.message,"Waiting for phone");
  }
}
async function startMobilePairing(){
  const button=$("#mobilePairButton");
  button.disabled=true;
  try{
    const localHost=["localhost","127.0.0.1","::1"].includes(window.location.hostname);
    if(window.location.protocol!=="https:"&&!localHost){
      throw new Error("Open VegAI over HTTPS on the laptop before pairing a phone camera.");
    }
    if(activeMobilePairing)await clearMobilePairing(true,true);
    $("#mobilePairingPanel").hidden=false;
    setMobilePairingState("Creating a secure link…","The one-time QR code will expire in five minutes.","0 / 5 photos received");
    const response=await apiRequest("/api/mobile-pairings",{method:"POST"});
    const pairing=response.data;
    activeMobilePairing={
      pairingId:pairing.pairing_id,
      desktopToken:pairing.desktop_token,
      pairingToken:new URLSearchParams(new URL(pairing.pair_url).hash.slice(1)).get("token"),
      pairUrl:pairing.pair_url,
      maxImages:pairing.max_images,
      loadedImageIds:new Set()
    };
    const currentPairing=activeMobilePairing;
    const qrResponse=await fetch(`/api/mobile-pairings/${encodeURIComponent(pairing.pairing_id)}/qr.png`,{
      method:"POST",
      headers:{
        Authorization:`Bearer ${pairing.desktop_token}`,
        "Content-Type":"application/json"
      },
      body:JSON.stringify({token:currentPairing.pairingToken})
    });
    if(!qrResponse.ok){
      const payload=await qrResponse.json().catch(()=>({}));
      throw new Error(payload.error?.message||`Could not generate pairing QR (${qrResponse.status})`);
    }
    const qrBlob=await qrResponse.blob();
    mobilePairingQrUrl=URL.createObjectURL(qrBlob);
    $("#mobilePairingQr").src=mobilePairingQrUrl;
    const link=$("#mobilePairingLink");
    link.href=pairing.pair_url;
    link.hidden=false;
    $("#copyMobilePairingLinkButton").hidden=false;
    connectMobilePairingSocket(currentPairing);
    await refreshMobilePairingStatus();
    mobilePairingPolling=setInterval(refreshMobilePairingStatus,2000);
  }catch(error){
    $("#mobilePairingPanel").hidden=false;
    setMobilePairingState("Could not start mobile pairing",error.message,"No phone connected");
    toast(error.message);
  }finally{
    button.disabled=false;
  }
}
function escapeHtml(value){
  return String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
}
function setupLiveInspectionLabels(){
  const identificationLabel=$("#identificationCard .identification-copy span");
  if(identificationLabel)identificationLabel.textContent="GEMINI VISUAL OBSERVATION";
  const notice=$("#inspection-view .demo-notice span");
  if(notice)notice.textContent="Images are sent to Google Gemini for visual analysis. Use a paid-tier API key; reports are AI observations and require human review.";
  $$("#inspection-view .demo-pill").forEach(label=>{label.textContent="Live API"});
}
function percentageRow(label,value,detail,colorClass=""){
  const percentage=value===null?null:Math.max(0,Math.min(100,value));
  return `<div class="percentage-row ${colorClass}"><div class="percentage-row-heading"><strong>${escapeHtml(label)}</strong><span>${percentage===null?"—":`${percentage}%`}</span></div><div class="percentage-track"><i style="width:${percentage===null?0:percentage}%"></i></div><small>${escapeHtml(detail)}</small></div>`;
}
function renderResult(result){
  const gradeColor=result.quality_grade==="Grade A"?"#E87524":result.quality_grade==="Grade B"?"#D69A27":"#D84A43";
  const inspectorRoleLabel=({farmer:"Farmer",inspector:"Quality Inspector","individual-user":"Individual User"})[result.inspector_role]||"Inspector";
  const defectRows=result.defects.map(defect=>{
    const percentage=Math.max(0,Math.min(100,Number(defect.percentage)||0));
    return `<div class="defect-detail-row" role="listitem">
      <div class="defect-detail-name">
        <span class="defect-detail-symbol"><i data-lucide="scan-eye"></i></span>
        <span class="defect-detail-title"><strong>${escapeHtml(defect.name)}</strong><small>${escapeHtml(defect.severity)} severity</small></span>
      </div>
      <div class="defect-detail-rate">
        <div class="defect-detail-rate-value"><strong>${percentage}%</strong><small>sample rate</small></div>
        <div class="defect-detail-progress" role="progressbar" aria-label="${escapeHtml(defect.name)} rate" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percentage}"><i style="width:${percentage}%"></i></div>
      </div>
      <div class="defect-detail-meta"><small>Affected objects</small><strong>${defect.count} / ${result.detected_objects}</strong></div>
      <div class="defect-detail-meta"><small>Demo weight</small><strong>${defect.weight} pts</strong></div>
    </div>`;
  }).join("");
  const defectColors=["#E87524","#D69A27","#6F9B72","#8D6CC3","#4B8AC7","#D84A43"];
  const defectRateTotal=result.defects.reduce((total,defect)=>total+(Number.isFinite(Number(defect.percentage))?Math.max(0,Number(defect.percentage)):0),0);
  let accumulatedDefectRate=0;
  const defectSegments=result.defects.map((defect,index)=>{
    const rate=Number.isFinite(Number(defect.percentage))?Math.max(0,Number(defect.percentage)):0;
    const start=defectRateTotal?accumulatedDefectRate/defectRateTotal*100:0;
    accumulatedDefectRate+=rate;
    const end=defectRateTotal?accumulatedDefectRate/defectRateTotal*100:0;
    return {defect,rate,color:defectColors[index%defectColors.length],start,end};
  });
  const defectGradient=defectRateTotal
    ?`conic-gradient(${defectSegments.map(segment=>`${segment.color} ${segment.start}% ${segment.end}%`).join(",")})`
    :"conic-gradient(#e9ede9 0 100%)";
  const defectRowsSummary=defectSegments.map(({defect,rate,color})=>`<div class="defect-legend-item"><i style="--defect-color:${color}" aria-hidden="true"></i><span class="defect-legend-copy"><strong>${escapeHtml(defect.name)}</strong><small>${defect.count} of ${result.detected_objects} sample objects · ${escapeHtml(defect.severity)}</small></span><b>${rate}%</b></div>`).join("");
  const rawSampleDefectRate=result.defective_percentage;
  const sampleDefectRate=rawSampleDefectRate!==null&&rawSampleDefectRate!==undefined&&rawSampleDefectRate!==""&&Number.isFinite(Number(rawSampleDefectRate))
    ?Math.max(0,Math.min(100,Number(rawSampleDefectRate)))
    :null;
  const defectRateGrade=sampleDefectRate===null?"Unavailable":sampleDefectRate<=80?"Grade A":"Grade B";
  const characteristicColors=["#4f9564","#4b8ac7","#d69a27","#8d6cc3","#e87524","#d84a43"];
  const characteristicRows=result.vegetable_characteristics.map((item,index)=>{
    const percentage=item.percentage===null?null:Math.max(0,Math.min(100,Number(item.percentage)||0));
    const detail=item.count===null?"Not available in demo data":`${item.count} of ${result.detected_objects} illustrative objects`;
    return `<div class="characteristic-item" style="--characteristic-color:${characteristicColors[index%characteristicColors.length]}">
      <i aria-hidden="true"></i>
      <span class="characteristic-item-copy"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(detail)}</small></span>
      <b>${percentage===null?"—":`${percentage}%`}</b>
      <span class="characteristic-item-track" aria-hidden="true"><i style="width:${percentage===null?0:percentage}%"></i></span>
    </div>`;
  }).join("");
  const healthPercentage=Math.max(0,Math.min(100,Number(result.healthy_percentage)||0));
  const healthRingStyle=`conic-gradient(#4f9564 0 ${healthPercentage}%, #e8eee8 ${healthPercentage}% 100%)`;
  const timestamp=new Date(result.inspection_timestamp).toLocaleString();
  const marketability=result.quality_grade==="Grade A"?"High":result.quality_grade==="Grade B"?"Medium":"Limited";
  const marketAction=result.quality_grade==="Grade A"?"Premium market":result.quality_grade==="Grade B"?"Regular market":"Processing / quick sale";
  const previousBatch=data.inspections.find(item=>(item.vegetable||item.detected_vegetable)===result.detected_vegetable&&(item.batch||item.batch_id)!==result.batch_id);
  const previousScore=previousBatch?(previousBatch.score??previousBatch.quality_score):null;
  const previousDefects=previousBatch?inspectionDefectRate(previousBatch):null;
  const scoreChange=Number.isFinite(previousScore)?result.quality_score-previousScore:null;
  const assessmentConcerns=result.defects.filter(defect=>defect.count>0).map(defect=>`${defect.name} (${defect.percentage}%)`).join(", ");
  const photos=result.photos?.length?result.photos:[{dataUrl:result.original_image,name:"Inspection image",slot:0}];
  const vegetableTitle=result.detected_vegetables.length?result.detected_vegetables.join(" + "):result.detected_vegetable;
  $("#analysisResult").innerHTML=`
    <header class="result-summary-hero panel">
      <div class="summary-hero-copy">
        <div class="summary-hero-kicker"><span class="summary-hero-icon"><i data-lucide="sprout"></i></span><span>QUALITY INSPECTION</span><span class="demo-pill">Illustrative demo</span></div>
        <h2>${escapeHtml(vegetableTitle)} inspection</h2>
        <p class="summary-hero-subtitle">A clear quality snapshot for this produce batch.</p>
        <div class="summary-hero-meta">
          <div><i data-lucide="boxes"></i><span><small>Batch ID</small><strong>${escapeHtml(result.batch_id)}</strong></span></div>
          <div><i data-lucide="map-pin"></i><span><small>Location</small><strong>${escapeHtml(result.location)}</strong></span></div>
          <div><i data-lucide="calendar-clock"></i><span><small>Inspected</small><strong>${escapeHtml(timestamp)}</strong></span></div>
          <div><i data-lucide="user-round"></i><span><small>Inspector type · name</small><strong>${escapeHtml(inspectorRoleLabel)} · ${escapeHtml(result.inspector||"Not specified")} · ${result.quantity} kg</strong></span></div>
        </div>
        <p class="summary-hero-id">${escapeHtml(result.inspection_id)} · Demo calculation, not AI inference</p>
      </div>
      <aside class="result-score-card">
        <span class="score-card-label">Overall quality score</span>
        <div class="score-ring summary-score-ring" style="--circle-value:${result.quality_score}%;--circle-color:${gradeColor}"><div><strong>${result.quality_score}</strong><span>/ 100</span></div></div>
        <div class="summary-grade-row"><span class="grade-badge ${gradeClass(result.quality_grade)}">${result.quality_grade}</span><span class="summary-status"><i></i>${escapeHtml(result.quality_status)}</span></div>
      </aside>
    </header>
    <section class="panel result-section defect-summary-panel">
      <div class="panel-head"><div><p class="eyebrow">DEFECT BREAKDOWN</p><h2>Sample defect rates</h2><p class="section-note">Illustrative sample data; category rates can overlap.</p></div><span class="demo-pill">Demo data</span></div>
      <div class="defect-breakdown-layout">
        <div class="defect-donut" style="--defect-chart:${defectGradient}" role="img" aria-label="Sample defect rate breakdown; ${result.defective_percentage}% of sample objects are labelled defective">
          <div class="defect-donut-center"><strong>${result.defective_percentage}%</strong><span>defective portion</span></div>
        </div>
        <div class="defect-breakdown-legend" aria-label="Sample defect categories">${defectRowsSummary}</div>
        <aside class="defect-grade-card" aria-label="Grade decision based on sample defect rate">
          <div class="defect-grade-card-heading"><span class="defect-grade-icon"><i data-lucide="badge-check"></i></span><span class="eyebrow">RATE-BASED RESULT</span></div>
          <strong class="defect-grade-value">${defectRateGrade}</strong>
          <p>${sampleDefectRate===null?"Sample defect rate unavailable":`${sampleDefectRate}% sample defect rate`}</p>
          <div class="defect-grade-rule"><span><strong>Grade A</strong><small>Up to 80% defects</small></span><span><strong>Grade B</strong><small>Above 80% defects</small></span></div>
        </aside>
      </div>
      <p class="section-note defect-chart-note">Ring segments show the relative mix of labelled defect categories; individual rates may overlap.</p>
    </section>
    <section class="panel result-section health-summary-panel"><div class="panel-head"><div><p class="eyebrow">OBJECT-LEVEL HEALTH</p><h2>Healthy vs defective</h2></div><span class="section-note">${result.detected_objects} illustrative objects · categories may overlap</span></div><div class="health-bar"><i style="width:${result.healthy_percentage}%"></i></div><div class="health-bar-legend"><span>Healthy ${result.healthy_percentage}% · ${result.healthy_objects}</span><span>Defective ${result.defective_percentage}% · ${result.defective_objects}</span></div></section>
    <section class="panel result-section characteristic-section"><div class="panel-head"><div><p class="eyebrow">SAMPLE MEASUREMENTS</p><h2>${escapeHtml(result.detected_vegetable)} characteristics</h2><p class="section-note">Illustrative measurements only. Unmeasured characteristics are marked unavailable.</p></div></div><div class="characteristic-summary">
      <div class="characteristic-health">
        <div class="characteristic-health-ring" role="img" aria-label="Illustrative quality health: ${healthPercentage}% healthy sample portion" style="--health-ring:${healthRingStyle}">
          <div><strong>${healthPercentage}%</strong><span>quality health</span></div>
        </div>
        <strong class="characteristic-health-caption">Healthy sample portion</strong>
        <small>${result.healthy_objects} of ${result.detected_objects} illustrative objects</small>
      </div>
      <div class="characteristic-list" aria-label="${escapeHtml(result.detected_vegetable)} sample characteristics">${characteristicRows}</div>
    </div></section>
    <section class="panel result-section defect-detail-section"><div class="panel-head"><div><p class="eyebrow">OBJECT COUNTS</p><h2>Defect details</h2><p class="section-note">Severity, affected sample objects, and object-level rate for each category.</p></div><span class="demo-pill">Illustrative data</span></div><div class="defect-detail-grid" role="list"><div class="defect-detail-header" aria-hidden="true"><span>Defect category</span><span>Sample rate</span><span>Affected objects</span><span>Demo weight</span></div>${defectRows}</div></section>
    <section class="panel result-section assessment-panel"><div class="panel-head"><div><p class="eyebrow">DEMO QUALITY ASSESSMENT</p><h2>Assessment & recommended actions</h2><p class="section-note">Rule-based sample summary for review; not an AI-generated image assessment.</p></div></div><p class="assessment-overview">This illustrative ${escapeHtml(result.detected_vegetable)} batch is graded ${escapeHtml(result.quality_grade)} with ${result.healthy_percentage}% healthy sample objects and ${result.defective_percentage}% labelled defective. Confirm condition with a qualified inspector before dispatch.</p><div class="assessment-grid"><article><strong>Quality strengths</strong><p>${result.healthy_percentage}% healthy sample portion; ${escapeHtml(result.freshness_assessment)} freshness estimate.</p></article><article><strong>Detected concerns</strong><p>${escapeHtml(assessmentConcerns||"No labelled defects in this demo sample.")}</p></article><article><strong>Market suitability</strong><p>${escapeHtml(marketAction)} · ${marketability.toLowerCase()} marketability (illustrative).</p></article><article><strong>Recommended action</strong><p>${result.defective_objects>0?"Separate visibly affected items and review the sample before packaging.":"Continue routine handling and confirm condition before dispatch."} ${result.reinspection_recommended?"Re-inspection is recommended by the demo rule.":"Re-inspection is not flagged by the demo rule."}</p></article><article><strong>Storage recommendation</strong><p>Follow commodity-specific storage guidance and monitor the batch condition before dispatch.</p></article></div><div class="result-recommendations">${result.recommendations.map(text=>`<p><i data-lucide="check"></i>${escapeHtml(text)}</p>`).join("")}</div></section>
    <section class="panel result-section market-panel"><div class="panel-head"><div><p class="eyebrow">MARKET & SORTING RECOMMENDATION</p><h2>${escapeHtml(result.quality_grade)} → ${escapeHtml(marketAction)}</h2><p class="section-note">Illustrative grade mapping; confirm buyer and local grading standards.</p></div><span class="grade-badge ${gradeClass(result.quality_grade)}">${marketability} marketability</span></div><div class="market-grade-list"><div class="${result.quality_grade==="Grade A"?"current":""}"><strong>Grade A</strong><span>Premium market</span></div><div class="${result.quality_grade==="Grade B"?"current":""}"><strong>Grade B</strong><span>Regular market</span></div><div class="${result.quality_grade==="Grade C"?"current":""}"><strong>Grade C</strong><span>Processing / quick sale</span></div></div><p class="section-note">Sort premium items separately, remove visibly damaged produce, re-inspect if quality is uncertain, and monitor storage conditions.</p></section>
    <section class="panel result-section batch-comparison-panel"><div class="panel-head"><div><p class="eyebrow">BATCH COMPARISON</p><h2>Previous ${escapeHtml(result.detected_vegetable)} batch</h2></div><span class="section-note">${previousBatch?escapeHtml(previousBatch.batch||previousBatch.batch_id):"No comparison data"}</span></div>${previousBatch?`<div class="comparison-metrics"><div><span>Current batch</span><strong>${result.quality_score}/100</strong><small>${result.defective_percentage}% defect-labelled portion</small></div><div><span>Previous batch</span><strong>${Number.isFinite(previousScore)?`${previousScore}/100`:"Unavailable"}</strong><small>${previousDefects===null||previousDefects===undefined?"Defect comparison unavailable":`${previousDefects}% defect-labelled portion`}</small></div><div><span>Quality change</span><strong class="${scoreChange===null?"":scoreChange>=0?"positive":"negative"}">${scoreChange===null?"Unavailable":`${scoreChange>0?"+":""}${scoreChange} points`}</strong><small>Compared with the previous sample record</small></div></div><p class="section-note">Freshness trend is unavailable because the previous record has no comparable freshness measure.</p>`:'<p class="section-note">No earlier batch record for this vegetable is available to compare.</p>'}</section>
    <section class="insights-panel result-insights"><div class="insights-title"><div class="spark-icon"><i data-lucide="sparkles"></i></div><div><p class="eyebrow">DERIVED FROM DEMO SAMPLE COUNTS</p><h2>Inspection insights & recommendations</h2></div></div><div class="result-recommendations"><p><i data-lucide="shield-alert"></i>Re-inspection ${result.reinspection_recommended?"recommended":"not flagged"} by the illustrative rule; confirm with a qualified inspector.</p><p><i data-lucide="boxes"></i>Sort premium items separately and remove visibly damaged produce before packaging.</p><p><i data-lucide="warehouse"></i>Monitor storage conditions and follow local commodity-specific guidance.</p></div></section>
    <details class="panel calculation-details"><summary>How is characteristic quality calculated?</summary><div><p><strong>Live formula:</strong> weighted defect score = sum(classified item count × characteristic penalty) / total classified items; final score = 100 − weighted defect score.</p><p>Onion penalties are Healthy 0, Sprouted 20, Damaged 50, and Rotten 100. Green Chilli penalties are Healthy 0, Spotted 30, Wrinkled 50, and Rotten 100. These provisional rules require validation and are not certified agricultural standards.</p><p><strong>Grade bands:</strong> A &gt; 90, B 80–90, C 70–&lt;80, D &lt;70.</p></div></details>
    <div class="result-actions"><button class="primary-button" id="saveInspectionButton"><i data-lucide="save"></i> Save to History</button><button class="secondary-button" id="linkStorageReportButton"><i data-lucide="warehouse"></i> Link to Storage Monitoring</button><button class="secondary-button" id="downloadResultButton"><i data-lucide="file-down"></i> Download PDF</button><button class="secondary-button" id="printInspectionButton"><i data-lucide="printer"></i> Print Report</button><button class="secondary-button" data-view="analytics"><i data-lucide="chart-no-axes-combined"></i> View Analytics</button><button class="secondary-button" id="shareInspectionButton"><i data-lucide="share-2"></i> Share Inspection</button><button class="secondary-button" id="viewResultBatchButton"><i data-lucide="boxes"></i> View batch</button><button class="secondary-button" id="viewInspectionHistoryButton"><i data-lucide="history"></i> View history</button><button class="secondary-button" id="startNewInspectionButton"><i data-lucide="rotate-ccw"></i> Inspect Again</button></div>`;
  $("#inspectionReferenceSelect").value=result.detected_vegetable;
  renderInspectionReferences(result.detected_vegetable,photos,result.defects);
  $("#inspectionReferencePanel").hidden=false;
  $("#analysisResult").hidden=false;
  lucide.createIcons();
  $(".result-summary-hero").scrollIntoView({behavior:"smooth",block:"start"});
}
async function apiRequest(url,options={}){
  let response;
  try{
    response=await fetch(url,options);
  }catch(error){
    throw new Error(`Could not reach the Flask API: ${error.message}`);
  }
  let payload;
  try{
    payload=await response.json();
  }catch(error){
    throw new Error(`Flask API returned an invalid response (${response.status})`);
  }
  if(!response.ok){
    const apiError=new Error(payload.error?.message||payload.message||`Request failed (${response.status})`);
    apiError.payload=payload;
    throw apiError;
  }
  return payload;
}
function mapLiveInspection(record){
  const detections=(record.images||[]).flatMap(image=>image.detections||[]);
  const vegetables=[...new Set(detections.filter(item=>item.class_type==="vegetable").map(item=>item.class_name))];
  const vegetable=vegetables.join(", ")||record.vegetable_type||"Not classified";
  const score=record.metrics?.quality_score??null;
  return {
    ...record,
    id:record.inspection_id,
    date:record.created_at?new Date(record.created_at).toLocaleString():"Not recorded",
    inspection_timestamp:record.created_at,
    batch:record.metadata?.batch_id||"",
    batch_id:record.metadata?.batch_id||"",
    vegetable,
    detected_vegetable:vegetable,
    grade:record.quality_grade||"Unavailable",
    score,
    quality_score:score,
    defect_percentage:record.metrics?.defect_area_percentage??null,
    characteristic_counts:record.metrics?.characteristic_counts??{},
    characteristic_percentages:record.metrics?.characteristic_percentages??{},
    weighted_defect_score:record.metrics?.weighted_defect_score??null,
    count_basis:record.metrics?.count_basis??"unavailable",
    total_classified_items:record.metrics?.total_classified_items??0,
    result_status:record.status,
    source:"live_backend"
  };
}
function inspectionImageCount(record){
  const imageReports=record.inspection_report?.image_reports;
  if(Array.isArray(imageReports))return imageReports.length;
  const images=record.images||[];
  if(images.some(image=>Object.prototype.hasOwnProperty.call(image,"status"))){
    return images.filter(image=>image.status==="completed").length;
  }
  return record.metrics?.total_images_processed??0;
}
function inspectionObservationCount(record){
  return (record.inspection_report?.image_reports||[])
    .reduce((count,imageReport)=>count+(imageReport.observations||[]).length,0);
}
function inspectionReviewStatus(record){
  const report=record.inspection_report;
  if(!report?.human_review_required)return "not_required";
  return report.review_status==="reviewed"?"reviewed":"pending";
}
function reviewStatusLabel(status){
  return status==="pending"?"Pending":status==="reviewed"?"Reviewed":"Not required";
}
async function refreshLiveInspectionData(){
  if(liveRefreshInProgress)return;
  liveRefreshInProgress=true;
  try{
    const [historyResponse,metricsResponse]=await Promise.all([
      apiRequest("/api/inspection/history?limit=500"),
      apiRequest("/api/dashboard/metrics")
    ]);
    data.inspections=historyResponse.data.map(mapLiveInspection);
    liveDashboardMetrics=metricsResponse.data;
    liveDataError="";
  }catch(error){
    data.inspections=[];
    liveDashboardMetrics=null;
    liveDataError=`Live data unavailable: ${error.message}`;
  }finally{
    liveRefreshInProgress=false;
    if($("#dashboard-view").classList.contains("active"))renderOverview();
    if($("#history-view").classList.contains("active"))renderHistory();
    if($("#analytics-view").classList.contains("active"))renderAnalytics();
    if($("#reports-view").classList.contains("active"))renderReports();
    if($("#qr-view").classList.contains("active"))populateQr();
  }
}
function renderLiveInspectionFailure(inspectionId,message,status="unavailable"){
  $("#analysisResult").innerHTML=`<article class="panel result-section"><div class="panel-head"><div><p class="eyebrow">LIVE INSPECTION</p><h2>Inspection ${escapeHtml(status)}</h2><p class="section-note">${escapeHtml(inspectionId||"No inspection ID")}</p></div><span class="status-badge status-review">${escapeHtml(status)}</span></div><p class="section-note">${escapeHtml(message)}</p><p class="section-note">No detection, defect area, quality score, or grade has been fabricated.</p><div class="result-actions"><button class="secondary-button" data-view="history">View inspection history</button><button class="primary-button" id="startNewInspectionButton">Try another inspection</button></div></article>`;
  $("#analysisResult").hidden=false;
  lucide.createIcons();
}
function renderLiveInspectionResult(record){
  if(record.inspection_report?.image_reports){
    renderVisionInspectionResult(record);
    return;
  }
  const metrics=record.metrics||{};
  const images=record.images||[];
  const detections=images.flatMap(image=>(image.detections||[]).map(detection=>({...detection,imageName:image.original_filename||image.filename||image.image_id})));
  const vegetables=[...new Set(detections.filter(item=>item.class_type==="vegetable").map(item=>item.class_name))];
  const vegetableDetections=detections.filter(item=>item.class_type==="vegetable");
  $("#identifiedVegetable").textContent=vegetables.join(", ")||"No mapped vegetable detected";
  $("#identificationConfidence").textContent=vegetableDetections.length
    ?`${vegetableDetections.length} model detection${vegetableDetections.length===1?"":"s"} returned.`
    :"The configured model returned no vegetable-class detections.";
  $("#identificationCard").hidden=false;
  const grade=record.quality_grade||"Unavailable";
  const score=metrics.quality_score;
  const defectArea=metrics.defect_area_percentage;
  const detectionRows=detections.map(item=>{
    const confidence=Number.isFinite(item.confidence)?`${(item.confidence*100).toFixed(1)}%`:"Unavailable";
    const coordinates=Array.isArray(item.bounding_box_xyxy)?item.bounding_box_xyxy.map(value=>Number(value).toFixed(1)).join(", "):"Unavailable";
    return `<tr><td>${escapeHtml(item.imageName)}</td><td>${escapeHtml(item.class_name)}</td><td>${escapeHtml(item.class_type)}</td><td>${confidence}</td><td>${escapeHtml(coordinates)}</td></tr>`;
  }).join("");
  const imageRows=images.map(image=>`<tr><td>${escapeHtml(image.original_filename||image.filename||image.image_id)}</td><td>${escapeHtml(image.status)}</td><td>${(image.detections||[]).length}</td><td>${image.segmentation?.available?`${image.segmentation.defect_area_percentage}%`:"Unavailable"}</td></tr>`).join("");
  const metadata=record.metadata||{};
  $("#analysisResult").innerHTML=`<article class="panel result-summary-hero"><div class="summary-hero-copy"><div class="summary-hero-kicker"><span class="summary-hero-icon"><i data-lucide="scan-eye"></i></span><span>LIVE MODEL RESULT</span></div><h2>${escapeHtml(vegetables.join(" + ")||"Vegetable class not identified")}</h2><p class="summary-hero-subtitle">Stored inspection output from the configured backend model.</p><div class="summary-hero-meta"><div><small>Inspection ID</small><strong>${escapeHtml(record.inspection_id)}</strong></div><div><small>Batch ID</small><strong>${escapeHtml(metadata.batch_id||"Not supplied")}</strong></div><div><small>Images processed</small><strong>${escapeHtml(metrics.total_images_processed??0)} / ${escapeHtml(metrics.total_images??images.length)}</strong></div></div></div><aside class="result-score-card"><span class="score-card-label">Configured quality score</span><strong>${score===null||score===undefined?"Unavailable":`${escapeHtml(score)} / 100`}</strong><p>${escapeHtml(metrics.quality_score_status||"No configured formula")}</p><span class="grade-badge">${escapeHtml(grade)}</span><small>${escapeHtml(record.grading_status||"Grade thresholds not configured")}</small></aside></article><section class="panel result-section"><div class="panel-head"><div><p class="eyebrow">INSPECTION SUMMARY</p><h2>Measured outputs</h2></div></div><div class="detail-summary-grid"><div class="detail-summary-card"><span>Detected defect instances</span><strong>${escapeHtml(metrics.total_detected_defects??0)}</strong></div><div class="detail-summary-card"><span>Vegetable detections</span><strong>${escapeHtml(metrics.total_vegetable_detections??0)}</strong></div><div class="detail-summary-card"><span>Defect area</span><strong>${defectArea===null||defectArea===undefined?"Unavailable":`${escapeHtml(defectArea)}%`}</strong></div><div class="detail-summary-card"><span>Healthy / defective counts</span><strong>${metrics.healthy_count===null||metrics.defective_count===null||metrics.healthy_count===undefined||metrics.defective_count===undefined?"Unavailable":`${escapeHtml(metrics.healthy_count)} / ${escapeHtml(metrics.defective_count)}`}</strong></div></div></section><section class="panel result-section"><div class="panel-head"><div><p class="eyebrow">IMAGE PROCESSING</p><h2>Uploaded images</h2></div></div><div class="table-scroll"><table><thead><tr><th>Image</th><th>Status</th><th>Detections</th><th>Mask area</th></tr></thead><tbody>${imageRows||'<tr><td colspan="4">No image processing records.</td></tr>'}</tbody></table></div></section><section class="panel result-section"><div class="panel-head"><div><p class="eyebrow">MODEL OUTPUT</p><h2>Detections and bounding boxes</h2><p class="section-note">Coordinates are pixel boxes from processed images; defect area is calculated only from segmentation masks.</p></div></div><div class="table-scroll"><table><thead><tr><th>Image</th><th>Class</th><th>Mapped type</th><th>Confidence</th><th>XYXY coordinates</th></tr></thead><tbody>${detectionRows||'<tr><td colspan="5">The model returned no detections.</td></tr>'}</tbody></table></div></section><div class="result-actions"><button class="secondary-button" data-view="history">View inspection history</button><button class="primary-button" id="startNewInspectionButton">Inspect another batch</button></div>`;
  $("#analysisResult").hidden=false;
  lucide.createIcons();
  $(".result-summary-hero").scrollIntoView({behavior:"smooth",block:"start"});
}
function renderVisionInspectionResult(record){
  const report=record.inspection_report||{};
  const images=Array.isArray(record.images)?record.images:[];
  const imageReports=Array.isArray(report.image_reports)?report.image_reports:[];
  const vegetables=record.vegetable_type||[...new Set(imageReports
    .map(imageReport=>imageReport.vegetable_type)
    .filter(name=>name&&name!=="Unknown"))].join(", ")||"Vegetable not identified";
  const unsupportedImageCount=imageReports.filter(imageReport=>imageReport.vegetable_type==="Unknown").length;
  const observations=imageReports.flatMap(imageReport=>Array.isArray(imageReport.observations)?imageReport.observations:[]);
  const observedCount=observations.filter(item=>item.status==="observed").length;
  const uncertainCount=observations.filter(item=>item.status==="uncertain").length;
  const metadata=record.metadata||{};
  const metrics=record.metrics||{};
  const inspectionDate=record.created_at?new Date(record.created_at):null;
  const dateLabel=inspectionDate&&!Number.isNaN(inspectionDate.getTime())
    ?inspectionDate.toLocaleString()
    :"Not recorded";
  const grade=record.quality_grade||"Unavailable";
  const gradeThresholds=metrics.grade_thresholds||{grade_a_above:90,grade_b_min_score:80,grade_c_min_score:70};
  const gradeRange=grade==="Grade A"
    ?`> ${gradeThresholds.grade_a_above}%`
    :grade==="Grade B"
      ?`${gradeThresholds.grade_b_min_score}% to <= ${gradeThresholds.grade_a_above}%`
      :grade==="Grade C"
        ?`${gradeThresholds.grade_c_min_score}% to < ${gradeThresholds.grade_b_min_score}%`
        :grade==="Grade D"
          ?`< ${gradeThresholds.grade_c_min_score}%`
          :"";
  const gradeMetric=gradeRange?`${grade} (${gradeRange})`:grade;
  const score=Number.isFinite(metrics.quality_score)?`${metrics.quality_score} / 100`:"Unavailable";
  const scoreLabel="Characteristic-weighted quality score";
  const scoreNote=Number.isFinite(metrics.weighted_defect_score)
    ?`Weighted defect score ${metrics.weighted_defect_score} / 100. Counts are ${metrics.count_basis==="verified_detection"?"verified detections":"observation estimates"} and provisional.`
    :"No classified item counts were available; no characteristic-weighted score was calculated.";
  const reviewRequired=report.human_review_required===true;
  const reviewStatus=report.review_status==="reviewed"?"Reviewed":reviewRequired?"Pending review":"Not required";
  const reviewButton=reviewRequired&&report.review_status!=="reviewed"
    ?`<button class="secondary-button" type="button" data-mark-reviewed="${escapeHtml(record.inspection_id)}"><i data-lucide="clipboard-check"></i> Mark reviewed</button>`
    :"";
  const detectionConfidences=images.flatMap(image=>(image.detections||[])
    .map(detection=>detection.confidence)
    .filter(value=>Number.isFinite(value)));
  const averageConfidence=detectionConfidences.length
    ?`${(detectionConfidences.reduce((sum,value)=>sum+value,0)/detectionConfidences.length*100).toFixed(1)}%`
    :"Unavailable";
  const characteristicCounts=metrics.characteristic_counts||{};
  const characteristicPercentages=metrics.characteristic_percentages||{};
  const totalClassified=Number.isInteger(metrics.total_classified_items)?metrics.total_classified_items:0;
  const characteristicCards=Object.entries(characteristicPercentages).map(([name,percentage])=>{
    const count=characteristicCounts[name]??0;
    const penalty=metrics.penalty_weights?.[name];
    return `<div class="detail-summary-card"><span>${escapeHtml(name[0].toUpperCase()+name.slice(1))}</span><strong>${escapeHtml(count)} (${escapeHtml(percentage)}%)</strong><small>${Number.isFinite(penalty)?`Penalty ${penalty}`:"Penalty unavailable"}</small></div>`;
  }).join("");
  const freshness=Number.isFinite(metrics.freshness_percentage)
    ?`${metrics.freshness_percentage.toFixed(1)}% (${metrics.freshness_assessed_image_count} explicitly assessed)`
    :"Unavailable — no explicit freshness observations";
  const sizeDistribution=Array.isArray(metrics.size_category_distribution)
    ?metrics.size_category_distribution
      .filter(item=>Number.isFinite(item.percentage))
      .map(item=>`${item.category} ${item.percentage.toFixed(1)}%`)
      .join(" · ")
    :"";
  const sizeCategory=sizeDistribution
    ?`${sizeDistribution} (${metrics.size_assessed_image_count} explicitly assessed)`
    :"Unavailable — no explicit size categories";
  const uniformityRating=Number.isFinite(metrics.uniformity_rating_score)
    ?`${metrics.uniformity_rating_score.toFixed(1)}% (${metrics.uniformity_assessed_image_count} explicitly assessed)`
    :"Unavailable — no explicit uniformity observations";
  const defectCount=Number.isFinite(metrics.total_detected_defects)
    ?metrics.total_detected_defects
    :"Unavailable";
  const imageById=new Map(images.map(image=>[image.image_id,image]));
  const detectionColor=label=>{
    const value=String(label||"").toLowerCase();
    if(value.includes("rotten"))return "#dc2626";
    if(value.includes("damage"))return "#f97316";
    if(value.includes("discolor"))return "#eab308";
    if(value.includes("sprout"))return "#2563eb";
    if(value.includes("undersized")||value.includes("under-sized"))return "#9ca3af";
    return "#7c3aed";
  };
  const boxMarkup=(image)=>{
    const width=Number(image.processed_width||image.original_width||image.width);
    const height=Number(image.processed_height||image.original_height||image.height);
    if(!width||!height)return "";
    return (image.detections||[]).filter(detection=>detection.class_type==="defect").map(detection=>{
      const box=detection.bounding_box_xyxy;
      if(!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite))return "";
      const [x1,y1,x2,y2]=box;
      const left=Math.max(0,Math.min(100,x1/width*100));
      const top=Math.max(0,Math.min(100,y1/height*100));
      const boxWidth=Math.max(0,Math.min(100-left,(x2-x1)/width*100));
      const boxHeight=Math.max(0,Math.min(100-top,(y2-y1)/height*100));
      if(!boxWidth||!boxHeight)return "";
      return `<span class="inspection-detection-box" style="--box-left:${left}%;--box-top:${top}%;--box-width:${boxWidth}%;--box-height:${boxHeight}%;--box-color:${detectionColor(detection.class_name)}" data-label="${escapeHtml(detection.class_name||"Defect")}"></span>`;
    }).join("");
  };
  const displayedReports=imageReports.length?imageReports:images.map(image=>({
    image_id:image.image_id,
    vegetable_type:image.vegetable_type||"Unknown",
    summary:"No per-image visual report was returned.",
    observations:[]
  }));
  const imageCards=displayedReports.map(imageReport=>{
    const image=imageById.get(imageReport.image_id)||{};
    const imageName=imageReport.filename||image.original_filename||image.filename||"Inspection image";
    const imageUrl=image.image_id
      ?`/api/inspection/${encodeURIComponent(record.inspection_id)}/images/${encodeURIComponent(image.image_id)}`
      :"";
    const imageWidth=Number(image.original_width||image.width)||4;
    const imageHeight=Number(image.original_height||image.height)||3;
    const boxes=boxMarkup(image);
    const imageObservations=(imageReport.observations||[]).map(item=>`<li><span class="observation-status ${item.status==="uncertain"?"uncertain":"observed"}">${escapeHtml(item.status)}</span><div><strong>${escapeHtml(item.label)}</strong><p>${escapeHtml(item.description)}</p><small>${escapeHtml(item.visual_evidence)}</small></div></li>`).join("");
    const emptyMessage=imageReport.vegetable_type==="Unknown"
      ?"No supported vegetable was identified in this image; no produce-condition assessment was made."
      :"No surface concern was reported. This does not prove the produce is defect-free.";
    return `<article class="panel inspection-image-report"><div class="inspection-image-heading"><div><p class="eyebrow">${escapeHtml(imageReport.vegetable_type||"Vegetable unknown")}</p><h3>${escapeHtml(imageName)}</h3></div><span class="demo-pill">${(image.detections||[]).filter(item=>item.class_type==="defect").length} model boxes</span></div>${imageUrl?`<div class="inspection-result-image-frame" style="aspect-ratio:${imageWidth}/${imageHeight}"><img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(imageName)}" loading="lazy">${boxes}</div>`:'<div class="inspection-result-image-empty">Image preview unavailable</div>'}<p class="inspection-image-summary">${escapeHtml(imageReport.summary||"No image summary was returned.")}</p><p class="section-note">${boxes?"Boxes are configured detector output.":"Bounding boxes are unavailable for Gemini visual observations."}</p><ul class="inspection-observation-list">${imageObservations||`<li class="inspection-observation-empty">${escapeHtml(emptyMessage)}</li>`}</ul></article>`;
  }).join("");
  const observationGroups=new Map();
  observations.forEach(item=>{
    const label=String(item.label||"Unlabelled observation");
    const group=observationGroups.get(label)||{observed:0,uncertain:0};
    if(item.status==="uncertain")group.uncertain+=1;
    else group.observed+=1;
    observationGroups.set(label,group);
  });
  const breakdownRows=Object.entries(characteristicPercentages).map(([label,percentage])=>{
    const count=characteristicCounts[label]??0;
    const penalty=metrics.penalty_weights?.[label];
    const width=Number.isFinite(percentage)?Math.max(0,Math.min(100,percentage)):0;
    return `<div class="live-observation-row"><div><strong>${escapeHtml(label[0].toUpperCase()+label.slice(1))}</strong><span>${count} items · ${percentage.toFixed(1)}% · penalty ${escapeHtml(penalty??"unavailable")}</span></div><div class="live-observation-track" role="img" aria-label="${percentage.toFixed(1)} percent ${escapeHtml(label)}"><i style="width:${width}%"></i></div></div>`;
  }).join("");
  const concerns=observations.map(item=>`${item.label} (${item.status})`).join(", ");
  const overallSummary=imageReports.map(item=>item.summary).filter(Boolean);
  const previousVegetables=new Set(String(record.vegetable_type||vegetables).split(",").map(item=>item.trim()).filter(item=>item&&item!=="Unknown"));
  const previousBatch=data.inspections.find(item=>{
    if((item.inspection_id||item.id)===record.inspection_id||item.status!=="completed"||!item.inspection_report)return false;
    const itemVegetables=new Set(String(item.vegetable_type||item.vegetable||"").split(",").map(value=>value.trim()));
    return [...previousVegetables].some(value=>itemVegetables.has(value));
  });
  const previousNoteCount=previousBatch?inspectionObservationCount(previousBatch):null;
  const currentBatch=metadata.batch_id||"Not supplied";
  const location=metadata.location||"Not supplied";
  const actionGuidance=uncertainCount
    ?"Review uncertain notes against the original images; re-inspect if the concern remains unclear."
    :observations.length
      ?"Review the noted areas in the images with an inspector before sorting or dispatch."
      :"Review the images before grading; no concern returned is not proof of defect-free produce.";
  $("#identifiedVegetable").textContent=vegetables;
  $("#identificationConfidence").textContent=unsupportedImageCount
    ?`No supported vegetable identified in ${unsupportedImageCount} image${unsupportedImageCount===1?"":"s"}; no produce-condition assessment was made.`
    :"Gemini visual report; no calibrated confidence score is provided. Human review is required.";
  $("#identificationCard").hidden=false;
  $("#inspectionReferencePanel").hidden=true;
  const resultSubtitle=unsupportedImageCount
    ?`${unsupportedImageCount} image${unsupportedImageCount===1?" does":"s do"} not show a supported vegetable. Upload clear Onion, Tomato, or Green Chilli photos for a produce-condition assessment.`
    :"Image-based observations only. They are not certified defect findings or agricultural grades.";
  $("#analysisResult").innerHTML=`
    <header class="result-summary-hero panel">
      <div class="summary-hero-copy">
        <div class="summary-hero-kicker"><span class="summary-hero-icon"><i data-lucide="scan-eye"></i></span><span>AI VISUAL INSPECTION · ${escapeHtml(report.provider||"Google Gemini")}</span></div>
        <h2>${escapeHtml(vegetables)} inspection</h2>
        <p class="summary-hero-subtitle">${escapeHtml(resultSubtitle)}</p>
        <div class="summary-hero-meta">
          <div><i data-lucide="boxes"></i><span><small>Batch ID</small><strong>${escapeHtml(currentBatch)}</strong></span></div>
          <div><i data-lucide="map-pin"></i><span><small>Location</small><strong>${escapeHtml(location)}</strong></span></div>
          <div><i data-lucide="calendar-clock"></i><span><small>Inspected</small><strong>${escapeHtml(dateLabel)}</strong></span></div>
          <div><i data-lucide="image"></i><span><small>Images analyzed</small><strong>${images.length}</strong></span></div>
        </div>
        <p class="summary-hero-id">${escapeHtml(record.inspection_id)} · ${escapeHtml(metadata.inspector||"Inspector not supplied")} · ${escapeHtml(metadata.quantity??"Quantity not supplied")} kg</p>
      </div>
      <aside class="result-score-card">
        <span class="score-card-label">${escapeHtml(scoreLabel)}</span>
        <strong class="live-result-score">${escapeHtml(score)}</strong>
        <div class="summary-grade-row"><span class="grade-badge">${escapeHtml(grade)}</span><span class="summary-status"><i></i>${escapeHtml(reviewRequired?`Human review ${reviewStatus.toLowerCase()}`:reviewStatus)}</span></div>
        <small>${escapeHtml(scoreNote)}</small>
      </aside>
    </header>
    <section class="panel result-section">
      <div class="panel-head"><div><p class="eyebrow">IMAGE ANALYSIS</p><h2>Uploaded produce and visual evidence</h2><p class="section-note">AI observations are image-only and require human review. The visual model does not return bounding boxes.</p></div></div>
      <div class="inspection-image-grid">${imageCards||'<p class="section-note">No uploaded image details are available for this report.</p>'}</div>
      <div class="detail-summary-grid inspection-output-metrics">
        <div class="detail-summary-card"><span>Model defect detections</span><strong>${escapeHtml(defectCount)}</strong></div>
        <div class="detail-summary-card"><span>AI observation notes</span><strong>${observations.length}</strong></div>
        <div class="detail-summary-card"><span>Observed / uncertain notes</span><strong>${observedCount} / ${uncertainCount}</strong></div>
        <div class="detail-summary-card"><span>Average detector confidence</span><strong>${escapeHtml(averageConfidence)}</strong></div>
      </div>
    </section>
    <section class="panel result-section">
      <div class="panel-head"><div><p class="eyebrow">QUALITY METRICS</p><h2>Characteristic-weighted quality assessment</h2><p class="section-note">Counts are aggregated across every uploaded image. Percentages use classified items, not image coverage. ${metrics.count_basis==="observation_estimate"?"The displayed values are observation estimates, not verified individual detections.":"The count basis is shown by the backend; no estimate should be presented as verified."}</p></div></div>
      <div class="detail-summary-grid inspection-output-metrics">
        <div class="detail-summary-card"><span>Overall quality</span><strong>${escapeHtml(score)}</strong></div>
        <div class="detail-summary-card"><span>Quality grade</span><strong>${escapeHtml(gradeMetric)}</strong></div>
        <div class="detail-summary-card"><span>Total classified items</span><strong>${escapeHtml(totalClassified)}</strong></div>
        <div class="detail-summary-card"><span>Count basis</span><strong>${escapeHtml(metrics.count_basis==="observation_estimate"?"Observation estimate":metrics.count_basis==="verified_detection"?"Verified detection":"Unavailable")}</strong></div>
        <div class="detail-summary-card"><span>Weighted defect score</span><strong>${Number.isFinite(metrics.weighted_defect_score)?`${escapeHtml(metrics.weighted_defect_score)} / 100`:"Unavailable"}</strong></div>
        ${characteristicCards||'<div class="detail-summary-card"><span>Characteristic counts</span><strong>Unavailable</strong></div>'}
      </div>
    </section>
    <section class="panel result-section">
      <div class="panel-head"><div><p class="eyebrow">CHARACTERISTIC BREAKDOWN</p><h2>Classified produce characteristics</h2><p class="section-note">Characteristic percentages are based on classified item counts. They are unavailable until reliable counts or clearly labeled estimates are returned.</p></div></div>
      <div class="live-observation-breakdown">${breakdownRows||'<p class="section-note">No visual observation notes were returned. This does not prove the produce is defect-free.</p>'}</div>
    </section>
    <section class="panel result-section assessment-panel">
      <div class="panel-head"><div><p class="eyebrow">AI QUALITY ASSESSMENT</p><h2>Model summary and reviewer guidance</h2><p class="section-note">Summaries below are returned by the vision model; additional guidance is not an AI grade.</p></div></div>
      <div class="assessment-grid">
        <article><strong>Overall assessment</strong><p>${overallSummary.length?overallSummary.map(text=>escapeHtml(text)).join("<br>"):"No model summary was returned."}</p></article>
        <article><strong>Quality strengths</strong><p>Not assessed by this visual-observation model.</p></article>
        <article><strong>Detected concerns</strong><p>${escapeHtml(concerns||"No concern was returned; this is not proof of defect-free produce.")}</p></article>
        <article><strong>Market suitability</strong><p>${grade==="Unavailable"?"No grade was assigned.":`${grade} under the provisional characteristic-weighted thresholds.`}</p></article>
        <article><strong>Recommended action</strong><p>${escapeHtml(actionGuidance)}</p></article>
        <article><strong>Storage recommendation</strong><p>Not returned by the AI model. Follow validated, commodity-specific storage guidance.</p></article>
      </div>
      <p class="section-note">${escapeHtml(report.limitations||"The score uses configured characteristic penalties and classified item counts. It is not defect area, a sale probability, or a certified grade.")}</p>
    </section>
    <section class="panel result-section market-panel">
      <div class="panel-head"><div><p class="eyebrow">MARKET & SORTING REFERENCE</p><h2>Grade mapping (not assigned to this inspection)</h2><p class="section-note">General workflow reference only; confirm buyer and local grading standards.</p></div></div>
      <div class="market-grade-list"><div><strong>Grade A</strong><span>Premium market</span></div><div><strong>Grade B</strong><span>Regular market</span></div><div><strong>Grade C</strong><span>Processing / quick sale</span></div></div>
      <p class="section-note">Review observed areas with an inspector, separate affected produce only after verification, and re-inspect if findings are uncertain.</p>
    </section>
    <section class="panel result-section batch-comparison-panel">
      <div class="panel-head"><div><p class="eyebrow">BATCH COMPARISON</p><h2>${previousBatch?"Previous comparable inspection":"No comparable previous batch"}</h2></div><span class="section-note">${escapeHtml(previousBatch?.metadata?.batch_id||previousBatch?.batch||"")}</span></div>
      ${previousBatch?`<div class="comparison-metrics"><div><span>Current characteristic score</span><strong>${escapeHtml(score)}</strong><small>${escapeHtml(totalClassified)} classified items</small></div><div><span>Previous characteristic score</span><strong>${escapeHtml(previousBatch.quality_score??previousBatch.score??"Unavailable")}</strong><small>Batch ${escapeHtml(previousBatch.metadata?.batch_id||previousBatch.batch||"Not supplied")}</small></div><div><span>Score change</span><strong>${Number.isFinite(previousBatch.quality_score??previousBatch.score)&&Number.isFinite(metrics.quality_score)?`${(metrics.quality_score-(previousBatch.quality_score??previousBatch.score)>0?"+":"")}${(metrics.quality_score-(previousBatch.quality_score??previousBatch.score)).toFixed(1)} points`:"Unavailable"}</strong><small>Weighted characteristic score, not defect area</small></div></div>`:'<p class="section-note">A score comparison appears when an earlier report contains characteristic-weighted data.</p>'}
    </section>
    <div class="result-actions">
      ${reviewButton}
      <button class="secondary-button" type="button" id="printInspection"><i data-lucide="printer"></i> Print report</button>
      <button class="secondary-button" type="button" data-view="history"><i data-lucide="history"></i> View history</button>
      <button class="primary-button" type="button" id="startNewInspectionButton"><i data-lucide="rotate-ccw"></i> Inspect another batch</button>
    </div>`;
  $("#analysisResult").hidden=false;
  lucide.createIcons();
  $(".result-summary-hero").scrollIntoView({behavior:"smooth",block:"start"});
}
async function runInspection(){
  const button=$("#runInspectionButton");
  button.disabled=true;
  $("#runInspectionLabel").textContent="Uploading images…";
  let inspectionId=null;
  let uploadedImageCount=0;
  try{
    const form=$("#inspectionForm");
    const details=new FormData(form);
    const selectedPhotos=photoSamples.filter(Boolean);
    const hasOnlyCurrentPairing=Boolean(activeMobilePairing)&&selectedPhotos.length>0&&selectedPhotos.every(
      photo=>photo.pairingId===activeMobilePairing.pairingId&&photo.remoteImageId
    );
    if(hasOnlyCurrentPairing){
      $("#runInspectionLabel").textContent="Saving paired images…";
      const metadata=Object.fromEntries(
        ["batchId","quantity","location","inspector","inspectorRole","inspectionMode"]
          .map(field=>[field,details.get(field)||""])
      );
      const upload=await apiRequest(
        `/api/mobile-pairings/${encodeURIComponent(activeMobilePairing.pairingId)}/promote`,
        {
          method:"POST",
          headers:{
            Authorization:`Bearer ${activeMobilePairing.desktopToken}`,
            "Content-Type":"application/json"
          },
          body:JSON.stringify({
            image_ids:selectedPhotos.map(photo=>photo.remoteImageId),
            metadata
          })
        }
      );
      inspectionId=upload.data.inspection_id;
      uploadedImageCount=upload.data.image_count;
      await clearMobilePairing(false);
    }else{
      const body=new FormData();
      for(let index=0;index<photoSamples.length;index++){
        const photo=photoSamples[index];
        if(!photo)continue;
        const imageResponse=await fetch(photo.dataUrl);
        const blob=await imageResponse.blob();
        const extension=blob.type==="image/png"?"png":blob.type==="image/webp"?"webp":"jpg";
        body.append("images",new File([blob],`inspection-${index+1}.${extension}`,{type:blob.type}));
      }
      for(const field of ["batchId","quantity","location","inspector","inspectorRole","inspectionMode"]){
        body.append(field,details.get(field)||"");
      }
      const upload=await apiRequest("/api/inspection/upload",{method:"POST",body});
      inspectionId=upload.data.inspection_id;
      uploadedImageCount=upload.data.image_count;
      if(activeMobilePairing)await clearMobilePairing(true,true);
    }
    $("#runInspectionLabel").textContent="Starting Gemini analysis…";
    await apiRequest(`/api/inspection/${encodeURIComponent(inspectionId)}/start`,{method:"POST"});
    const deadline=Date.now()+10*60*1000;
    while(Date.now()<deadline){
      const statusResponse=await apiRequest(`/api/inspection/${encodeURIComponent(inspectionId)}/status`);
      const status=statusResponse.data;
      if(status.status==="completed"){
        const resultResponse=await apiRequest(`/api/inspection/${encodeURIComponent(inspectionId)}/result`);
        currentInspectionResult=resultResponse.data;
        renderLiveInspectionResult(currentInspectionResult);
        toast("Gemini visual inspection completed and saved");
        await refreshLiveInspectionData();
        return;
      }
      if(status.status==="unavailable"||status.status==="failed"){
        throw new Error(status.error?.message||`Inspection ${status.status}`);
      }
      $("#runInspectionLabel").textContent=`Processing ${status.progress?.processed||0}/${status.progress?.total||uploadedImageCount}…`;
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    throw new Error("Inspection is still processing. Check its status in Inspection History.");
  }catch(error){
    const apiError=error.payload?.error;
    renderLiveInspectionFailure(inspectionId,apiError?.message||error.message,apiError?.code||"unavailable");
    toast(apiError?.message||error.message);
    await refreshLiveInspectionData();
  }finally{
    updatePhotoWorkflow();
  }
}

function getFilteredAnalysisReports(){
  const rangeDays=Number($("#analyticsRange")?.value||30);
  const cutoff=Date.now()-rangeDays*24*60*60*1000;
  const vegetable=$("#analyticsVegetable")?.value||"all";
  const grade=$("#analyticsGrade")?.value||"all";
  return data.inspections.filter(report=>{
    if((report.status||report.result_status)!=="completed")return false;
    const timestamp=Date.parse(report.inspection_timestamp||"");
    if(!Number.isFinite(timestamp)||timestamp<cutoff)return false;
    const reportVegetables=String(report.detected_vegetable||report.vegetable||"")
      .split(",").map(value=>value.trim()).filter(Boolean);
    return (vegetable==="all"||reportVegetables.includes(vegetable))&&
      (grade==="all"||(report.quality_grade||report.grade)===grade);
  }).sort((a,b)=>Date.parse(a.inspection_timestamp)-Date.parse(b.inspection_timestamp));
}
function aggregateAnalysisDefects(reports){
  const totals=new Map();
  reports.forEach(report=>{
    const imageReports=report.inspection_report?.image_reports;
    if(!Array.isArray(imageReports))return;
    const reportLabels=new Set();
    imageReports.forEach(imageReport=>{
      const imageLabels=new Set();
      (Array.isArray(imageReport.observations)?imageReport.observations:[]).forEach(observation=>{
        if(observation.status!=="observed"||observation.is_concern!==true)return;
        const name=String(observation.label||"").trim();
        if(name)imageLabels.add(name);
      });
      imageLabels.forEach(name=>{
        const total=totals.get(name)||{name,count:0,reportCount:0};
        total.count+=1;
        reportLabels.add(name);
        totals.set(name,total);
      });
    });
    reportLabels.forEach(name=>{totals.get(name).reportCount+=1});
  });
  return [...totals.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name));
}
function renderAnalytics(){
  const filtered=getFilteredAnalysisReports();
  const scores=filtered.map(report=>report.quality_score??report.score).filter(value=>typeof value==="number"&&Number.isFinite(value));
  const average=values=>values.length?Math.round(values.reduce((sum,value)=>sum+value,0)/values.length):null;
  const averageScore=average(scores);
  const gradedReports=filtered.filter(report=>["Grade A","Grade B","Grade C","Grade D"].includes(report.quality_grade||report.grade));
  const gradeACount=gradedReports.filter(report=>(report.quality_grade||report.grade)==="Grade A").length;
  const gradeAShare=gradedReports.length?Math.round(gradeACount/gradedReports.length*100):null;
  const characteristicTotals=new Map();
  filtered.forEach(report=>{
    Object.entries(report.characteristic_counts||report.metrics?.characteristic_counts||{}).forEach(([name,count])=>{
      if(Number.isFinite(count))characteristicTotals.set(name,(characteristicTotals.get(name)||0)+count);
    });
  });
  const mostFrequentCharacteristic=[...characteristicTotals.entries()].sort((a,b)=>b[1]-a[1])[0]||null;
  $("#analyticsMetrics").innerHTML=[
    metricCard("clipboard-check","Completed inspections",filtered.length.toLocaleString(),"From inspection history"),
    metricCard("badge-check","Average quality score",averageScore===null?"—":`${averageScore}/100`,`${scores.length} scored inspections`),
    metricCard("chart-pie","Grade A share",gradeAShare===null?"—":`${gradeAShare}%`,`${gradeACount} of ${gradedReports.length} graded inspections`),
    metricCard("scan-eye","Most frequent characteristic",mostFrequentCharacteristic?escapeHtml(mostFrequentCharacteristic[0]):"—",mostFrequentCharacteristic?`${mostFrequentCharacteristic[1]} classified items`:"No classified characteristic data")
  ].join("");
  $("#analyticsDataNote").textContent=liveDataError
    ?`Live inspection data unavailable: ${liveDataError}`
    :filtered.length
      ?`Showing ${filtered.length} completed inspection report${filtered.length===1?"":"s"} from live history. Characteristic percentages use classified item counts, not image coverage.`
      :"No completed inspection reports match these filters.";
  const trendPeriod=$("#trendSegment .active")?.dataset.period||"daily";
  const buckets=new Map();
  filtered.forEach(report=>{
    const timestamp=Date.parse(report.inspection_timestamp||"");
    if(!Number.isFinite(timestamp))return;
    const date=new Date(timestamp);
    date.setHours(0,0,0,0);
    if(trendPeriod==="weekly")date.setDate(date.getDate()-((date.getDay()+6)%7));
    if(trendPeriod==="monthly")date.setDate(1);
    const key=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
    const bucket=buckets.get(key)||{date,scoreTotal:0,scoreCount:0,defectTotal:0,defectCount:0};
    const score=report.quality_score??report.score;
    const characteristicPercentages=report.characteristic_percentages||report.metrics?.characteristic_percentages||{};
    const highestPenaltyName=Object.entries(characteristicPercentages).sort((a,b)=>Number(b[1])-Number(a[1]))[0]?.[0];
    const defectRate=highestPenaltyName && highestPenaltyName!=="healthy"
      ?Number(characteristicPercentages[highestPenaltyName])
      :0;
    if(Number.isFinite(score)){bucket.scoreTotal+=score;bucket.scoreCount+=1}
    if(Number.isFinite(defectRate)){bucket.defectTotal+=defectRate;bucket.defectCount+=1}
    buckets.set(key,bucket);
  });
  const trendBuckets=[...buckets.values()].sort((a,b)=>a.date-b.date).slice(-12);
  const trendLabelOptions=trendPeriod==="monthly"?{month:"short",year:"2-digit"}:{month:"short",day:"numeric"};
  const trendLabels=trendBuckets.map(bucket=>{
    const label=bucket.date.toLocaleDateString(undefined,trendLabelOptions);
    return trendPeriod==="weekly"?`Week of ${label}`:label;
  });
  chartConfig($("#analyticsTrendChart"),{type:"line",data:{labels:trendLabels,datasets:[
    {label:"Average quality score",data:trendBuckets.map(bucket=>bucket.scoreCount?Math.round(bucket.scoreTotal/bucket.scoreCount):null),borderColor:chartColors.green,backgroundColor:"rgba(39,103,73,.08)",fill:true,tension:.35,borderWidth:2},
    {label:"Most prominent characteristic share",data:trendBuckets.map(bucket=>bucket.defectCount?Math.round(bucket.defectTotal/bucket.defectCount):null),borderColor:chartColors.terra,tension:.35,borderWidth:2,yAxisID:"y1"}
  ]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{position:"bottom",labels:{boxWidth:8,usePointStyle:true,font:{size:10}}}},scales:{y:{beginAtZero:true,max:100,grid:{color:"#edf0ed"}},y1:{position:"right",beginAtZero:true,max:100,grid:{display:false},ticks:{callback:value=>`${value}%`}},x:{grid:{display:false}}}}});
  const gradeLabels=["Grade A","Grade B","Grade C","Grade D"];
  const gradeCounts=gradeLabels.map(label=>filtered.filter(report=>(report.quality_grade||report.grade)===label).length);
  chartConfig($("#analyticsGradeChart"),{type:"doughnut",data:{labels:gradeLabels,datasets:[{data:gradeCounts,backgroundColor:[chartColors.green,chartColors.gold,chartColors.terra,"#7a5c4f"],borderWidth:0}]},options:{cutout:"68%",responsive:true,maintainAspectRatio:false,plugins:{legend:{position:"bottom",labels:{boxWidth:8,font:{size:10}}}}}});
  const frequentCharacteristics=[...characteristicTotals.entries()].sort((a,b)=>b[1]-a[1]).slice(0,8);
  chartConfig($("#defectChart"),{type:"bar",data:{labels:frequentCharacteristics.map(([name])=>name),datasets:[{label:"Classified items",data:frequentCharacteristics.map(([,count])=>count),backgroundColor:frequentCharacteristics.map((_,index)=>[chartColors.terra,chartColors.gold,chartColors.sage,chartColors.pale,chartColors.green,"#c7cfc9"][index%6]),borderRadius:4}]},options:{indexAxis:"y",responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{x:{beginAtZero:true,grid:{color:"#edf0ed"}},y:{grid:{display:false}}}}});
  const vegetableStats=data.vegetables.map(name=>{
    const reports=filtered.filter(report=>String(report.detected_vegetable||report.vegetable||"").split(",").map(value=>value.trim()).includes(name));
    return {
      name,
      healthy:average(reports.map(report=>report.characteristic_percentages?.healthy).filter(value=>typeof value==="number"&&Number.isFinite(value))),
      defective:average(reports.map(report=>{
        const percentages=report.characteristic_percentages||{};
        return Object.entries(percentages).filter(([characteristic])=>characteristic!=="healthy").reduce((sum,[,percentage])=>sum+(Number(percentage)||0),0);
      }).filter(value=>typeof value==="number"&&Number.isFinite(value)))
    };
  }).filter(item=>filtered.some(report=>String(report.detected_vegetable||report.vegetable||"").split(",").map(value=>value.trim()).includes(item.name)));
  chartConfig($("#vegetableChart"),{type:"bar",data:{labels:vegetableStats.map(item=>item.name),datasets:[
    {label:"Healthy characteristic (%)",data:vegetableStats.map(item=>item.healthy),backgroundColor:chartColors.green,borderRadius:4},
    {label:"Non-healthy characteristic (%)",data:vegetableStats.map(item=>item.defective),backgroundColor:chartColors.terra,borderRadius:4}
  ]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{position:"bottom",labels:{boxWidth:8,font:{size:10}}}},scales:{x:{grid:{display:false}},y:{beginAtZero:true,max:100,grid:{color:"#edf0ed"}}}}});
  const lowestScoreReport=[...filtered].filter(report=>Number.isFinite(report.quality_score??report.score)).sort((a,b)=>(a.quality_score??a.score)-(b.quality_score??b.score))[0]||null;
  const insights=filtered.length?[
    mostFrequentCharacteristic
      ?["Most frequent characteristic",`${mostFrequentCharacteristic[0]}: ${mostFrequentCharacteristic[1]} classified items across selected reports.`]
      :["Most frequent characteristic","No classified characteristic counts are present in the selected reports."],
    lowestScoreReport
      ?["Lowest characteristic score",`${lowestScoreReport.detected_vegetable||lowestScoreReport.vegetable||"Unknown"} · ${lowestScoreReport.batch_id||lowestScoreReport.batch||"No batch ID"} · ${lowestScoreReport.quality_score??lowestScoreReport.score}/100`]
      :["Characteristic score","No weighted quality scores are available in the selected reports."],
    ["Inspections analyzed",`${filtered.length} completed live inspection${filtered.length===1?"":"s"} match the selected date, vegetable and grade filters.`]
  ]:[["No inspection reports",liveDataError?`Could not load live inspection history: ${liveDataError}`:"No completed live inspection reports match the selected filters."]];
  $("#insightGrid").innerHTML=insights.map(([title,text])=>`<div class="insight-card"><strong>${escapeHtml(title)}</strong><p>${escapeHtml(text)}</p></div>`).join("");
  const reportRows=[...filtered].reverse().slice(0,50).map(report=>{
    const inspectionId=report.inspection_id||report.id;
    const score=Number.isFinite(report.quality_score)?`${report.quality_score}/100`:"Unavailable";
    const classified=Number.isInteger(report.total_classified_items)?`${report.total_classified_items} (${report.count_basis==="observation_estimate"?"estimate":"basis: "+(report.count_basis||"unavailable")})`:"Unavailable";
    return `<tr><td>${escapeHtml(report.date||"Not recorded")}</td><td>${escapeHtml(report.detected_vegetable||report.vegetable||"Not classified")}</td><td>${escapeHtml(report.batch_id||report.batch||"—")}</td><td>${escapeHtml(score)}</td><td>${escapeHtml(report.quality_grade||report.grade||"Unavailable")}</td><td>${escapeHtml(classified)}</td><td><button class="secondary-button" data-inspection="${escapeHtml(inspectionId)}">Open report</button></td></tr>`;
  }).join("");
  $("#analyticsInspectionTable").innerHTML=reportRows||'<tr><td colspan="7">No completed inspection reports match these filters.</td></tr>';
  lucide.createIcons();
}

function renderStorage(){
  checkStorageDangerAlerts();
  $("#storageSummary").innerHTML=[
    metricCard("warehouse","Active storage units",data.storage.length,"Illustrative"),
    metricCard("boxes","Monitored batches",data.storage.length,"Illustrative"),
    metricCard("triangle-alert","High-risk batches",data.storage.filter(row=>row.risk==="High").length,"Sample"),
    metricCard("thermometer","Avg. temperature",`${(data.storage.reduce((sum,row)=>sum+row.temp,0)/data.storage.length).toFixed(1)}°C`,"Demo")
  ].join("");
  const select=$("#storageBatchSelect");select.innerHTML=data.storage.map(r=>`<option value="${r.batch}">${r.batch}</option>`).join("");
  drawStorageChart(select.value);
  renderStorageTimeline(select.value);
  renderStorageInspectionReports(select.value);
  $("#storageCards").innerHTML=data.storage.map(row=>`<article class="storage-card"><div class="storage-card-head"><span class="veg-dot">${initials(row.vegetable)}</span><span class="risk-level">${row.risk} risk</span></div><h3>${escapeHtml(row.unit)}</h3><p>${escapeHtml(row.batch)} · ${escapeHtml(row.vegetable)}</p><p>${row.temp}°C · ${row.humidity}% RH · ${escapeHtml(row.capacity)} capacity</p><div class="storage-values"><div><span>Quality</span><strong>${row.quality}</strong></div><div><span>Duration</span><strong>${row.days.length} days</strong></div><div><span>Deterioration</span><strong>${row.days[0]-row.days.at(-1)} pts</strong></div></div><button class="secondary-button" data-storage-detail="${escapeHtml(row.batch)}">View unit details</button></article>`).join("");
  lucide.createIcons();
}
function storageDangerReasons(row){
  const reasons=[];
  if(row.risk==="High")reasons.push("batch risk is marked High");
  if(Number.isFinite(row.temp)){
    if(row.temp>18)reasons.push(`temperature ${row.temp}°C exceeds 18°C`);
    else if(row.temp<5)reasons.push(`temperature ${row.temp}°C is below 5°C`);
  }
  if(Number.isFinite(row.humidity)){
    if(row.humidity>85)reasons.push(`humidity ${row.humidity}% exceeds 85%`);
    else if(row.humidity<55)reasons.push(`humidity ${row.humidity}% is below 55%`);
  }
  return reasons;
}
function checkStorageDangerAlerts(){
  const nextStates={...storageDangerStates};
  const newAlerts=[];
  const recipient=$(".profile strong")?.textContent?.trim()||"Registered user";
  data.storage.forEach(row=>{
    const reasons=storageDangerReasons(row);
    const dangerous=reasons.length>0;
    if(dangerous&&!storageDangerStates[row.batch]){
      newAlerts.push({
        title:"Demo storage condition: dangerous",
        detail:`Demo alert for ${recipient}: ${row.batch} (${row.vegetable}) is ${reasons.join(", ")}. Reading: ${row.temp}°C, ${row.humidity}% RH. These are illustrative readings, not live sensor data.`,
        severity:"Critical",
        category:"storage",
        read:false
      });
    }
    nextStates[row.batch]=dangerous;
  });
  const statesChanged=Object.keys(nextStates).some(batch=>nextStates[batch]!==storageDangerStates[batch])||
    Object.keys(storageDangerStates).some(batch=>!(batch in nextStates));
  if(!newAlerts.length&&!statesChanged)return;
  const previousNotifications=data.notifications.slice();
  if(newAlerts.length)data.notifications.unshift(...newAlerts);
  try{
    if(newAlerts.length)localStorage.setItem("vegai-alerts",JSON.stringify(data.notifications));
    if(statesChanged)localStorage.setItem("vegai-storage-danger-states",JSON.stringify(nextStates));
  }catch(error){
    data.notifications.splice(0,data.notifications.length,...previousNotifications);
    if(newAlerts.length){
      try{localStorage.setItem("vegai-alerts",JSON.stringify(previousNotifications))}
      catch(restoreError){toast("Storage alert could not be saved or rolled back")}
    }
    toast("Could not save storage alert status to browser storage");
    return;
  }
  Object.keys(storageDangerStates).forEach(batch=>delete storageDangerStates[batch]);
  Object.assign(storageDangerStates,nextStates);
  if(newAlerts.length){
    renderAlerts();
    toast(`Demo danger alert shown in-app for ${recipient}`);
  }
}
function storageInspectionReportMarkup(batchId){
  const links=storageInspectionLinks.filter(link=>link.batch===batchId);
  const reports=links.map(link=>{
    const report=data.inspections.find(item=>item.id===link.inspectionId||item.inspection_id===link.inspectionId);
    return report?{link,report}:null;
  }).filter(Boolean);
  if(!reports.length)return '<p class="section-note">No inspection reports linked to this storage batch yet. After a demo scan, choose “Link to Storage Monitoring” to add its report.</p>';
  return reports.map(({link,report})=>`<article class="storage-ai-report-row"><div class="storage-ai-report-main"><div><p class="eyebrow">DEMO INSPECTION · ${escapeHtml(report.id||report.inspection_id)}</p><strong>${escapeHtml(report.vegetable||report.detected_vegetable)} · ${escapeHtml(report.grade||report.quality_grade)}</strong><small>Inspection batch ${escapeHtml(report.batch||report.batch_id)} · Linked ${escapeHtml(new Date(link.linkedAt).toLocaleString())}</small></div><div class="storage-ai-report-metrics"><span>Score <strong>${escapeHtml(report.score??report.quality_score)}</strong></span><span>Defective <strong>${escapeHtml(report.defect_percentage??report.defective_percentage)}%</strong></span></div></div><button class="secondary-button" data-inspection="${escapeHtml(report.id||report.inspection_id)}">View report</button></article>`).join("");
}
function renderStorageInspectionReports(batchId){
  $("#storageInspectionReports").innerHTML=storageInspectionReportMarkup(batchId);
}
function drawStorageChart(batchId){
  const row=data.storage.find(r=>r.batch===batchId)||data.storage[0];
  chartConfig($("#storageChart"),{type:"line",data:{labels:["Day 1","Day 2","Day 3","Day 4","Day 5"],datasets:[{label:"Quality score",data:row.days,borderColor:chartColors.green,backgroundColor:"rgba(39,103,73,.08)",fill:true,tension:.35,borderWidth:2},{label:"Freshness demonstration",data:row.days.map((v,i)=>v-(i*1.5)),borderColor:chartColors.gold,borderDash:[5,4],tension:.35,borderWidth:2}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{position:"bottom",labels:{boxWidth:8,font:{size:10}}}},scales:{y:{min:40,max:100,grid:{color:"#edf0ed"}},x:{grid:{display:false}}}}});
}

function renderBatches(search=$("#batchSearch")?.value||"",grade=$("#batchGradeFilter")?.value||"all",status=$("#batchStatusFilter")?.value||"all",sort=$("#batchSort")?.value||"newest"){
  const term=search.toLowerCase();
  let rows=data.batches.filter(r=>`${r.id} ${r.supplier} ${r.vegetable}`.toLowerCase().includes(term)&&(grade==="all"||r.grade===grade)&&(status==="all"||r.status===status));
  if(sort==="quantity-high")rows=rows.sort((a,b)=>b.quantity-a.quantity);
  if(sort==="quantity-low")rows=rows.sort((a,b)=>a.quantity-b.quantity);
  $("#batchTable").innerHTML=rows.map(row=>`<tr><td><button class="text-button" data-batch-detail="${escapeHtml(row.id)}"><strong>${escapeHtml(row.id)}</strong></button></td><td>${escapeHtml(row.vegetable)}</td><td>${row.quantity} kg</td><td>${escapeHtml(row.supplier)}</td><td><span class="grade-badge ${gradeClass(row.grade)}">${escapeHtml(row.grade)}</span></td><td><span class="status-badge ${statusClass(row.status)}">${escapeHtml(row.status)}</span></td><td><button class="action-button" data-batch-detail="${escapeHtml(row.id)}" aria-label="View batch details"><i data-lucide="arrow-up-right"></i></button></td></tr>`).join("")||'<tr><td colspan="7">No batches match these filters.</td></tr>';
  lucide.createIcons();
}
function renderHistory(search=$("#historySearch")?.value||"",vegetable=$("#historyVegetable")?.value||"all",reviewStatus=$("#historyReviewStatus")?.value||"all",status=$("#historyStatus")?.value||"all",from=$("#historyFromDate")?.value||"",to=$("#historyToDate")?.value||"",sort=$("#historySort")?.value||"newest"){
  const term=search.toLowerCase();
  let rows=data.inspections.filter(row=>{
    const date=new Date(row.inspection_timestamp||row.date);
    const day=Number.isNaN(date.getTime())?"":date.toISOString().slice(0,10);
    return (`${row.id||row.inspection_id} ${row.batch||row.batch_id} ${row.vegetable||row.detected_vegetable}`.toLowerCase().includes(term))&&
      (vegetable==="all"||row.vegetable===vegetable||row.detected_vegetable===vegetable)&&
      (reviewStatus==="all"||inspectionReviewStatus(row)===reviewStatus)&&
      (status==="all"||(row.status||row.result_status)===status)&&(!from||!day||day>=from)&&(!to||!day||day<=to);
  });
  if(sort==="oldest")rows=rows.reverse();
  const completedReports=rows.filter(row=>(row.status||row.result_status)==="completed"&&Array.isArray(row.inspection_report?.image_reports)).length;
  const historyNote=$("#historyDataNote");
  if(historyNote){
    if(liveDataError==="Live inspection data is loading")historyNote.textContent="Loading saved inspections from the AI inspection service…";
    else if(liveDataError.startsWith("Live data unavailable:"))historyNote.textContent=liveDataError;
    else historyNote.textContent=`${rows.length} inspection${rows.length===1?"":"s"} shown · ${completedReports} completed AI report${completedReports===1?"":"s"}.`;
  }
  $("#historyTable").innerHTML=rows.map(row=>{
    const inspectionId=row.id||row.inspection_id;
    const review=inspectionReviewStatus(row);
    const reviewAction=review==="pending"?`<button class="text-button" type="button" data-mark-reviewed="${escapeHtml(inspectionId)}">Mark reviewed</button>`:escapeHtml(reviewStatusLabel(review));
    const inspectionStatus=row.status||row.result_status||"uploaded";
    const hasAiReport=inspectionStatus==="completed"&&Array.isArray(row.inspection_report?.image_reports);
    const score=row.quality_score??row.metrics?.quality_score;
    const scoreLabel=Number.isFinite(score)?`${score}/100`:"Unavailable";
    const grade=row.quality_grade||row.grade||"Unavailable";
    const reportAction=`<button class="secondary-button" type="button" data-inspection="${escapeHtml(inspectionId)}"><i data-lucide="${hasAiReport?"file-search":"eye"}"></i> ${hasAiReport?"View AI report":"View details"}</button>`;
    return `<tr><td><strong>${escapeHtml(inspectionId)}</strong></td><td>${escapeHtml(row.date||new Date(row.inspection_timestamp).toLocaleString())}</td><td>${escapeHtml(row.vegetable||row.detected_vegetable||"Not classified")}</td><td>${escapeHtml(row.batch||row.batch_id||"—")}</td><td>${escapeHtml(scoreLabel)}</td><td><span class="grade-badge ${gradeClass(grade)}">${escapeHtml(grade)}</span></td><td>${inspectionImageCount(row)}</td><td>${inspectionObservationCount(row)}</td><td>${reviewAction}</td><td><span class="status-badge ${statusClass(inspectionStatus)}">${escapeHtml(inspectionStatus)}</span></td><td>${reportAction}</td></tr>`;
  }).join("")||`<tr><td colspan="11">${liveDataError.startsWith("Live data unavailable:")?`Inspection history unavailable: ${escapeHtml(liveDataError)}`:liveDataError==="Live inspection data is loading"?"Loading saved inspection records…":data.inspections.length?"No inspections match these filters.":"No saved inspections are available yet."}</td></tr>`;
  lucide.createIcons();
}
function showInspectionDetails(inspectionId){
  const record=data.inspections.find(item=>item.id===inspectionId||item.inspection_id===inspectionId);
  if(!record){toast("Inspection report was not found");return}
  if(record.status==="completed"&&record.inspection_report){
    currentInspectionResult=record;
    switchView("inspection");
    renderLiveInspectionResult(record);
    return;
  }
  const metrics=record.metrics||{};
  const detectionCount=(record.images||[]).reduce((total,image)=>total+(image.detections||[]).length,0);
  const defectArea=metrics.defect_area_percentage===null||metrics.defect_area_percentage===undefined?"Unavailable":`${metrics.defect_area_percentage}%`;
  openModal("Live inspection details",`<p><strong>${escapeHtml(record.inspection_id)}</strong> · ${escapeHtml(record.vegetable||"Not classified")}</p><p>Date: ${escapeHtml(record.date||"Not recorded")} · Batch: ${escapeHtml(record.batch||"Not supplied")}</p><p>Status: ${escapeHtml(record.status||"Unknown")} · Images: ${escapeHtml(record.images?.length||0)} · Model detections: ${detectionCount}</p><p>Defect area: ${escapeHtml(defectArea)} · Quality score: ${escapeHtml(metrics.quality_score??"Unavailable")} · Grade: ${escapeHtml(record.quality_grade||"Unavailable")}</p><p>Outputs shown here are values saved by the configured model; unsupported calculations remain unavailable.</p><div class="modal-actions"><button class="secondary-button" id="cancelModal">Close</button><button class="primary-button" id="printInspection">Print report</button></div>`);
}
async function markInspectionReviewed(inspectionId,button){
  if(button.disabled)return;
  button.disabled=true;
  try{
    const response=await apiRequest(`/api/inspection/${encodeURIComponent(inspectionId)}/review`,{method:"POST"});
    if(currentInspectionResult?.inspection_id===inspectionId){
      currentInspectionResult=response.data;
      if($("#inspection-view").classList.contains("active")&&!$("#analysisResult").hidden){
        renderLiveInspectionResult(currentInspectionResult);
      }
    }
    toast("Inspection marked as reviewed");
    await refreshLiveInspectionData();
  }catch(error){
    toast(`Could not update review status: ${error.message}`);
  }finally{
    if(button.isConnected)button.disabled=false;
  }
}
function pdfSafeText(value){
  return String(value??"").replace(/[^\x20-\x7E]/g,char=>({
    "·":" | ","°":" deg","→":"->","≥":">=","÷":"/","×":"x","–":"-","—":"-","’":"'","“":'"',"”":'"'
  }[char]||"?"));
}
function createInspectionPdf(result){
  const PdfDocument=window.jspdf?.jsPDF;
  if(!PdfDocument)throw new Error("PDF generator is unavailable. Check your internet connection and reload.");
  const pdf=new PdfDocument({unit:"mm",format:"a4"});
  const pageWidth=pdf.internal.pageSize.getWidth();
  const pageHeight=pdf.internal.pageSize.getHeight();
  const margin=16;
  const contentWidth=pageWidth-margin*2;
  let y=20;
  pdf.setProperties({title:`VegAI Inspection ${result.inspection_id}`,subject:"Illustrative quality inspection report"});
  const ensureSpace=height=>{
    if(y+height>pageHeight-18){pdf.addPage();y=18}
  };
  const addText=(value,size=10,bold=false,color=[45,45,45],indent=0)=>{
    pdf.setFont("helvetica",bold?"bold":"normal");
    pdf.setFontSize(size);
    pdf.setTextColor(...color);
    const lines=pdf.splitTextToSize(pdfSafeText(value),contentWidth-indent);
    const lineHeight=size*.43+1.4;
    ensureSpace(lines.length*lineHeight);
    pdf.text(lines,margin+indent,y);
    y+=lines.length*lineHeight;
  };
  const addSection=title=>{
    ensureSpace(12);
    pdf.setFillColor(255,241,226);
    pdf.roundedRect(margin,y-4,contentWidth,9,2,2,"F");
    pdf.setFont("helvetica","bold");
    pdf.setFontSize(10);
    pdf.setTextColor(190,86,19);
    pdf.text(pdfSafeText(title),margin+3,y+2);
    y+=11;
  };
  pdf.setFillColor(232,117,36);
  pdf.rect(0,0,pageWidth,5,"F");
  pdf.setFont("helvetica","bold");
  pdf.setFontSize(21);
  pdf.setTextColor(35,47,38);
  pdf.text("VegAI Inspection Report",margin,y);
  y+=8;
  addText("ILLUSTRATIVE DEMO RESULT - NOT A LIVE AI ANALYSIS",9,true,[190,86,19]);
  y+=3;
  addSection("Inspection details");
  const role=({farmer:"Farmer",inspector:"Quality Inspector","individual-user":"Individual User"})[result.inspector_role]||"Inspector";
  const previousBatch=data.inspections.find(item=>(item.vegetable||item.detected_vegetable)===result.detected_vegetable&&(item.batch||item.batch_id)!==result.batch_id);
  const previousScore=previousBatch?(previousBatch.score??previousBatch.quality_score):null;
  const previousDefects=previousBatch?inspectionDefectRate(previousBatch):null;
  [
    ["Inspection ID",result.inspection_id],
    ["Date and time",new Date(result.inspection_timestamp).toLocaleString()],
    ["Vegetable",result.detected_vegetable],
    ["Auto-identified vegetable",result.auto_identified_vegetable||"Unavailable"],
    ["Inspector corrected identification",result.identification_corrected?"Yes":"No"],
    ["Batch ID",result.batch_id],
    ["Inspector",`${role} - ${result.inspector||"Not specified"}`],
    ["Location",result.location],
    ["Quantity",`${result.quantity} kg`],
    ["Inspection type",result.inspection_mode==="individual"?"Individual / Farmer":"Procurement Centre / Batch"],
    ["Identification confidence",result.identification_confidence===null?"Unavailable":`${result.identification_confidence}% (simulated)`],
    ["Model version",result.model_version||"No live model connected"]
  ].forEach(([label,value])=>addText(`${label}: ${value}`,10));
  y+=2;
  addSection("Quality summary");
  [
    `Quality score: ${result.quality_score}/100`,
    `Grade: ${result.quality_grade} - ${result.quality_status}`,
    `Healthy sample: ${result.healthy_percentage}% (${result.healthy_objects} objects)`,
    `Defective sample: ${result.defective_percentage}% (${result.defective_objects} objects)`,
    `Objects assessed: ${result.detected_objects} illustrative sample objects`,
    `Rotten-labelled sample rate: ${result.urs_percentage}%`,
    `Physical damage rate: ${result.physical_damage_percentage}%`,
    `Sprouting rate: ${result.sprouting_percentage}%`,
    `Freshness: ${result.freshness_assessment}`,
    `Size classification: ${result.size_classification}`,
    `Re-inspection recommended: ${result.reinspection_recommended?"Yes":"No"}`,
    `Weighted demo penalty: ${result.weighted_penalty} points`
  ].forEach(line=>addText(line,10));
  y+=2;
  addSection("Defect breakdown");
  addText("Defect | Count | Sample rate | Severity | Weight",9,true,[90,90,90]);
  result.defects.forEach(defect=>addText(`${defect.name} | ${defect.count} | ${defect.percentage}% | ${defect.severity} | ${defect.weight}`,9));
  y+=2;
  addSection("Sample characteristics");
  result.vegetable_characteristics.forEach(item=>addText(`${item.name}: ${item.count===null?"Not available":`${item.count} objects (${item.percentage}%)`}`,9));
  y+=2;
  addSection("Assessment and market recommendation");
  const marketability=result.quality_grade==="Grade A"?"High":result.quality_grade==="Grade B"?"Medium":"Limited";
  const marketAction=result.quality_grade==="Grade A"?"Premium market":result.quality_grade==="Grade B"?"Regular market":"Processing / quick sale";
  const concerns=result.defects.filter(defect=>defect.count>0).map(defect=>`${defect.name} (${defect.percentage}%)`).join(", ");
  [
    `Market suitability: ${marketAction} - ${marketability} marketability (illustrative)`,
    `Quality strengths: ${result.healthy_percentage}% healthy sample portion; ${result.freshness_assessment} freshness estimate`,
    `Detected concerns: ${concerns||"No labelled defects in this demo sample"}`,
    `Storage recommendation: Follow commodity-specific storage guidance and monitor the batch before dispatch`,
    `Previous comparison: ${previousBatch?`${previousBatch.batch||previousBatch.batch_id} scored ${previousScore??"unavailable"}/100 with ${previousDefects??"unavailable"}% defects`:"No earlier batch record is available"}`,
    `Characteristic score formula: 100 - sum(classified item count x provisional characteristic penalty) / total classified items. Grades: A >90, B 80-90, C 70-<80, D <70.`
  ].forEach(line=>addText(line,9));
  y+=2;
  addSection("Recommendations");
  result.recommendations.forEach((recommendation,index)=>addText(`${index+1}. ${recommendation}`,9,false,[55,55,55],2));
  addText("Follow commodity-specific storage guidance and have a qualified inspector verify produce condition before dispatch.",9);
  const photos=result.photos?.length?result.photos:(result.original_image?[{dataUrl:result.original_image,name:"Inspection image",slot:0}]:[]);
  if(photos.length){
    y+=2;
    addSection("Inspection photos");
    photos.forEach((photo,index)=>{
      const image=pdf.getImageProperties(photo.dataUrl);
      const maxWidth=contentWidth;
      const maxHeight=74;
      const scale=Math.min(maxWidth/image.width,maxHeight/image.height);
      const width=image.width*scale;
      const height=image.height*scale;
      ensureSpace(height+16);
      addText(`Photo ${index+1}: ${photo.name||"Inspection image"}`,9,true);
      pdf.addImage(photo.dataUrl,"JPEG",margin,y,width,height,undefined,"FAST");
      y+=height+5;
    });
  }
  const pageCount=pdf.getNumberOfPages();
  for(let page=1;page<=pageCount;page++){
    pdf.setPage(page);
    pdf.setFont("helvetica","normal");
    pdf.setFontSize(8);
    pdf.setTextColor(120,120,120);
    pdf.text(`VegAI | Illustrative demo report | Page ${page} of ${pageCount}`,margin,pageHeight-8);
  }
  return pdf.output("blob");
}
function openInspectionPdfDatabase(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open("vegai-inspection-pdfs",1);
    request.onupgradeneeded=()=>{
      if(!request.result.objectStoreNames.contains("reports"))request.result.createObjectStore("reports",{keyPath:"inspectionId"});
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error||new Error("Could not open browser PDF storage"));
    request.onblocked=()=>reject(new Error("PDF storage is blocked by another open app tab"));
  });
}
async function saveInspectionPdf(result){
  if(!window.indexedDB)throw new Error("This browser does not support saved PDF history");
  const blob=createInspectionPdf(result);
  const filename=`VegAI-${String(result.inspection_id).replace(/[^a-zA-Z0-9-]/g,"-")}.pdf`;
  const database=await openInspectionPdfDatabase();
  try{
    await new Promise((resolve,reject)=>{
      const transaction=database.transaction("reports","readwrite");
      transaction.objectStore("reports").put({inspectionId:result.inspection_id,filename,blob});
      transaction.oncomplete=resolve;
      transaction.onerror=()=>reject(transaction.error||new Error("Could not save the PDF report"));
      transaction.onabort=()=>reject(transaction.error||new Error("PDF report save was cancelled"));
    });
  }finally{database.close()}
}
async function readInspectionPdf(inspectionId){
  const database=await openInspectionPdfDatabase();
  try{
    return await new Promise((resolve,reject)=>{
      const transaction=database.transaction("reports","readonly");
      const request=transaction.objectStore("reports").get(inspectionId);
      request.onsuccess=()=>resolve(request.result||null);
      request.onerror=()=>reject(request.error||new Error("Could not read the saved PDF report"));
    });
  }finally{database.close()}
}
async function downloadInspectionPdf(inspectionId){
  const record=data.inspections.find(item=>item.inspection_id===inspectionId||item.id===inspectionId);
  if(!record){toast("Inspection report was not found in history");return}
  try{
    let saved=await readInspectionPdf(inspectionId);
    if(!saved){
      await saveInspectionPdf(record);
      saved=await readInspectionPdf(inspectionId);
    }
    if(!saved?.blob)throw new Error("PDF report is missing from browser storage");
    const url=URL.createObjectURL(saved.blob);
    const link=document.createElement("a");
    link.href=url;
    link.download=saved.filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    toast("Inspection PDF downloaded");
  }catch(error){
    toast(error.message||"Could not download the inspection PDF");
  }
}

function renderReports(){
  const reports=data.inspections
    .filter(report=>(report.status||report.result_status)==="completed")
    .sort((a,b)=>Date.parse(b.inspection_timestamp||"")-Date.parse(a.inspection_timestamp||""));
  $("#reportsDataNote").textContent=liveDataError
    ?`Live inspection history unavailable: ${liveDataError}`
    :reports.length
      ?`${reports.length} completed inspection report${reports.length===1?"":"s"} loaded from live inspection history.`
      :"No completed inspections are available in live history yet.";
  $("#reportGrid").innerHTML=reports.map(report=>{
    const inspectionId=report.inspection_id||report.id;
    const score=Number.isFinite(report.quality_score)?`${report.quality_score}/100`:"Unavailable";
    const classified=Number.isInteger(report.total_classified_items)
      ?`${report.total_classified_items} classified items`
      :"Unavailable";
    return `<article class="report-card"><div class="report-icon"><i data-lucide="clipboard-check"></i></div><p class="eyebrow">INSPECTION REPORT</p><h3>${escapeHtml(report.detected_vegetable||report.vegetable||"Vegetable not identified")}</h3><p>Batch ${escapeHtml(report.batch_id||report.batch||"—")} · ${escapeHtml(report.date||"Date unavailable")}</p><p>Score <strong>${escapeHtml(score)}</strong> · Grade <strong>${escapeHtml(report.quality_grade||report.grade||"Unavailable")}</strong></p><p>Classified items: ${escapeHtml(classified)} · ${inspectionImageCount(report)} images analysed</p><button class="secondary-button" data-inspection="${escapeHtml(inspectionId)}"><i data-lucide="file-search"></i> Open full report</button><button class="secondary-button" data-inspection-pdf="${escapeHtml(inspectionId)}"><i data-lucide="download"></i> Download PDF</button></article>`;
  }).join("")||'<p class="empty-state">Completed inspection reports will appear here after analysis.</p>';
  lucide.createIcons();
}
function renderVerification(){
  $("#verificationGrid").innerHTML=verificationRecords.map(record=>`<article class="verification-card"><div class="verification-card-head"><span class="grade-badge ${gradeClass(record.grade)}">${escapeHtml(record.grade)}</span><span class="status-badge ${record.status==="Verified"?"status-inspected":record.status==="Pending"?"status-pending":"status-review"}">${escapeHtml(record.status)}</span></div><h3>${escapeHtml(record.batch)}</h3><p>${escapeHtml(record.vegetable)} · Pre-dispatch quality verification</p><div class="verification-meta"><div><span>Seller</span><strong>${escapeHtml(record.seller)}</strong></div><div><span>Buyer</span><strong>${escapeHtml(record.buyer)}</strong></div><div><span>Inspector</span><strong>${escapeHtml(record.inspector)}</strong></div></div><button class="secondary-button view-verification" data-verification-batch="${escapeHtml(record.batch)}"><i data-lucide="badge-check"></i> View evidence</button>${record.status==="Pending"?`<div class="verification-actions"><button class="text-button" data-verification-decision="Verified" data-verification-batch="${escapeHtml(record.batch)}">Approve</button><button class="text-button" data-verification-decision="Rejected" data-verification-batch="${escapeHtml(record.batch)}">Reject</button></div>`:""}</article>`).join("");lucide.createIcons();
}

function populateQr(){
  const select=$("#qrBatchSelect");
  const previousId=select.value;
  const reports=data.inspections.filter(report=>(report.status||report.result_status)==="completed");
  select.innerHTML=reports.map(report=>{
    const inspectionId=report.inspection_id||report.id;
    const batchId=report.batch_id||report.batch||`Inspection ${inspectionId}`;
    const vegetable=report.vegetable||report.detected_vegetable||"Vegetable not identified";
    const grade=report.quality_grade||report.grade||"Grade unavailable";
    const parsedDate=report.inspection_timestamp?new Date(report.inspection_timestamp):null;
    const date=parsedDate&&!Number.isNaN(parsedDate.getTime())?parsedDate.toLocaleDateString():"Date unavailable";
    return `<option value="${escapeHtml(inspectionId)}">${escapeHtml(batchId)} · ${escapeHtml(vegetable)} · ${escapeHtml(grade)} · ${escapeHtml(date)}</option>`;
  }).join("")||'<option value="">No completed inspections available</option>';
  if(reports.some(report=>(report.inspection_id||report.id)===previousId))select.value=previousId;
  updateQr();
}
function updateQr(){
  if(qrPreviewUrl){URL.revokeObjectURL(qrPreviewUrl);qrPreviewUrl=null}
  const inspectionId=$("#qrBatchSelect").value;
  const row=data.inspections.find(report=>(report.inspection_id||report.id)===inspectionId);
  $("#qrPlaceholder").innerHTML='<i data-lucide="qr-code"></i>';
  $("#downloadQrButton").hidden=true;
  $("#generateQrButton").disabled=!row;
  if(!row){
    $("#qrVegetable").value="";
    $("#qrGrade").value="";
    $("#qrDate").value="";
    $("#qrTicketBatch").textContent="No completed inspection";
    $("#qrTicketDetails").textContent="Complete an inspection first";
    $("#qrStatus").textContent="QR generation is available for completed live inspections.";
    lucide.createIcons();
    return;
  }
  const batchId=row.batch_id||row.batch||`Inspection ${inspectionId}`;
  const vegetable=row.vegetable||row.detected_vegetable||"Vegetable not identified";
  const grade=row.quality_grade||row.grade||"Unavailable";
  const date=row.inspection_timestamp?new Date(row.inspection_timestamp):null;
  $("#qrVegetable").value=vegetable;
  $("#qrGrade").value=grade;
  $("#qrDate").value=date&&!Number.isNaN(date.getTime())?date.toLocaleString():"Date unavailable";
  $("#qrTicketBatch").textContent=batchId;
  $("#qrTicketDetails").textContent=`${vegetable} · ${grade}`;
  $("#qrStatus").textContent="Generate a QR that opens this saved inspection report.";
  lucide.createIcons();
}
async function generateQr(){
  const inspectionId=$("#qrBatchSelect").value;
  const row=data.inspections.find(report=>(report.inspection_id||report.id)===inspectionId);
  if(!row){toast("Select a completed inspection first");return}
  const button=$("#generateQrButton");
  button.disabled=true;
  $("#qrStatus").textContent="Generating QR code…";
  try{
    const response=await fetch(`/api/inspection/${encodeURIComponent(inspectionId)}/qr.png`);
    if(!response.ok){
      const payload=await response.json();
      throw new Error(payload.error?.message||`QR generation failed (${response.status})`);
    }
    const imageBlob=await response.blob();
    if(!imageBlob.type.startsWith("image/"))throw new Error("QR service returned an invalid image");
    if($("#qrBatchSelect").value!==inspectionId)return;
    if(qrPreviewUrl)URL.revokeObjectURL(qrPreviewUrl);
    qrPreviewUrl=URL.createObjectURL(imageBlob);
    const image=document.createElement("img");
    image.src=qrPreviewUrl;
    image.alt=`QR code for ${row.batch_id||row.batch||`inspection ${inspectionId}`}`;
    $("#qrPlaceholder").replaceChildren(image);
    const download=$("#downloadQrButton");
    download.href=qrPreviewUrl;
    download.download=`inspection-${inspectionId}-qr.png`;
    download.hidden=false;
    $("#qrStatus").textContent="QR ready. Scanning it opens this saved report on the current VegAI server.";
    lucide.createIcons();
  }catch(error){
    $("#qrStatus").textContent=`Could not generate QR: ${error.message}`;
    toast(`Could not generate QR: ${error.message}`);
  }finally{
    const selectedId=$("#qrBatchSelect").value;
    button.disabled=!data.inspections.some(report=>(report.inspection_id||report.id)===selectedId&&(report.status||report.result_status)==="completed");
  }
}
function renderDataset(){
  const verified=uploadedDataset.filter(item=>item.verified).length;
  $("#datasetMetrics").innerHTML=[
    metricCard("images","Dataset images",(1248+uploadedDataset.length).toLocaleString(),`+${uploadedDataset.length}`),
    metricCard("sprout","Vegetable categories","4","Supported"),
    metricCard("scan-line","Defect categories","24","Illustrative guide"),
    metricCard("badge-check","Verified images",`${842+verified}`,"Sample + local"),
    metricCard("clock","Unverified images",`${406+uploadedDataset.length-verified}`,"Review queue")
  ].join("");
  const examples=[["Onion batch","14 images","onion"],["Tomato batch","22 images","tomato"],["Green chilli batch","18 images","chilli"],["Potato sample","12 images","potato"],["Mixed defect sample","9 images","defect"]].map(([title,count,type])=>({title,count,type,example:true}));
  const reportVegetables={onion:"Onion",tomato:"Tomato",chilli:"Green Chilli",potato:"Potato"};
  const reportCounts=data.inspections.reduce((counts,report)=>{
    const vegetable=report.vegetable||report.detected_vegetable;
    if(vegetable)counts[vegetable]=(counts[vegetable]||0)+1;
    return counts;
  },{});
  const term=($("#datasetSearch")?.value||"").toLowerCase();
  const cards=examples.concat(uploadedDataset);
  $("#datasetGrid").innerHTML=cards.filter(item=>`${item.title||""} ${item.name||""} ${item.label||""} ${item.category||""}`.toLowerCase().includes(term)).map(item=>item.example
    ?`<article class="dataset-item"><div class="dataset-thumb dataset-example-thumb dataset-example-${item.type}" role="img" aria-label="${escapeHtml(item.title)} illustrative produce image">${item.type==="chilli"?'<img class="dataset-example-image" src="assets/green-chilli-dataset-photo.jpg" alt="">':item.type==="tomato"?'<img class="dataset-example-image" src="assets/tomato-dataset-photo.jpg" alt="">':item.type==="onion"?'<img class="dataset-example-image" src="assets/onion-dataset-photo.jpg" alt="">':item.type==="potato"?'<img class="dataset-example-image" src="assets/potato-dataset-photo.jpg" alt="">':item.type==="defect"?'<span class="dataset-mixed-gallery" aria-hidden="true"><img class="dataset-mixed-feature" src="assets/mixed-produce-dataset-photo.jpg" alt=""><img src="assets/onion-dataset-photo.jpg" alt=""><img src="assets/tomato-dataset-photo.jpg" alt=""><img src="assets/green-chilli-dataset-photo.jpg" alt=""><img src="assets/potato-dataset-photo.jpg" alt=""></span>':`<span class="reference-produce ${item.type}" aria-hidden="true"></span>`}</div><div class="dataset-item-info"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.count)} · JPG / PNG · sample dataset</span><div class="dataset-item-actions"><button class="text-button dataset-label-button" data-dataset-label="${escapeHtml(item.type)}">Review labels</button><button class="text-button dataset-reports-button" data-dataset-reports="${escapeHtml(reportVegetables[item.type]||"all")}">Reports (${item.type==="defect"?data.inspections.length:reportCounts[reportVegetables[item.type]]||0})</button></div></div></article>`
    :`<article class="dataset-item"><div class="dataset-thumb dataset-upload-thumb"><img src="${item.dataUrl}" alt="${escapeHtml(item.name)}"></div><div class="dataset-item-info"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.category)} · ${item.verified?"Verified":"Unverified"}</span><button class="text-button dataset-verify-button" data-dataset-id="${item.id}">${item.verified?"View label":"Verify label"}</button></div></article>`
  ).join("")||'<p class="empty-state">No dataset images match this search.</p>';
  $("#datasetHistory").innerHTML=uploadedDataset.slice(0,6).map(item=>`<div class="dataset-history-row"><span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.category)} · ${escapeHtml(item.label)} · ${new Date(item.addedAt).toLocaleString()}</small></span><span class="status-badge ${item.verified?"status-inspected":"status-pending"}">${item.verified?"Verified":"Unverified"}</span></div>`).join("")||'<p class="section-note">Uploaded images and label reviews will appear here. Example dataset records are illustrative.</p>';
  lucide.createIcons();
}
function openDatasetReports(vegetable){
  const reports=data.inspections.filter(report=>vegetable==="all"||(report.vegetable||report.detected_vegetable)===vegetable);
  const rows=reports.map(report=>{
    const inspectionId=report.id||report.inspection_id||"Unknown report";
    const reportVegetable=report.vegetable||report.detected_vegetable||"Unknown";
    const date=report.date||(report.inspection_timestamp?new Date(report.inspection_timestamp).toLocaleString():"Not recorded");
    const batch=report.batch||report.batch_id||"—";
    const grade=report.grade||report.quality_grade||"—";
    const score=report.score??report.quality_score??"—";
    return `<tr><td>${escapeHtml(inspectionId)}</td><td>${escapeHtml(date)}</td><td>${escapeHtml(reportVegetable)}</td><td>${escapeHtml(batch)}</td><td>${escapeHtml(grade)}</td><td>${escapeHtml(score)}</td><td><button type="button" class="secondary-button" data-inspection="${escapeHtml(inspectionId)}">Open report</button></td></tr>`;
  }).join("");
  const title=vegetable==="all"?"All vegetables":vegetable;
  const content=reports.length
    ?`<p class="section-note">Saved demo reports are illustrative and do not come from a connected AI model.</p><div class="table-scroll"><table><thead><tr><th>Inspection</th><th>Date</th><th>Vegetable</th><th>Batch</th><th>Grade</th><th>Score</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
    :`<p class="section-note">No saved demo reports for ${escapeHtml(title)} yet. Run a demo analysis to add one.</p>`;
  openModal(`${title} demo reports`,`${content}<div class="modal-actions"><button class="secondary-button" id="cancelModal">Close</button></div>`);
}
function readDatasetImages(files){
  const selected=[...files];
  $("#datasetUpload").value="";
  if(!selected.length)return;
  if(selected.length>5){toast("Upload a maximum of five images at a time");return}
  selected.forEach(file=>{
    if(!file.type.startsWith("image/")||file.size>10*1024*1024){toast(`${file.name}: choose an image up to 10 MB`);return}
    const reader=new FileReader();
    reader.onload=()=>{
      uploadedDataset.unshift({id:`dataset-${Date.now()}-${Math.random().toString(16).slice(2,7)}`,name:file.name,dataUrl:reader.result,category:"Onion",label:"Unclassified",verified:false,addedAt:new Date().toISOString()});
      renderDataset();
    };
    reader.onerror=()=>toast(`Could not read ${file.name}`);
    reader.readAsDataURL(file);
  });
}
function downloadCsv(filename,rows){
  if(!rows.length){toast("There are no records to export");return}
  const columns=Object.keys(rows[0]);
  const csv=[columns.join(","),...rows.map(row=>columns.map(column=>`"${String(row[column]??"").replace(/"/g,'""')}"`).join(","))].join("\r\n");
  const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");
  link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();
  URL.revokeObjectURL(url);
}

function referenceCaptureCardMarkup(vegetable,photo,index,defects){
  const positiveDefects=defects.filter(defect=>Array.isArray(defect)?defect[1]>0:defect.count>0);
  const assignment=positiveDefects.length?positiveDefects[index%positiveDefects.length]:null;
  const defectName=assignment?(Array.isArray(assignment)?assignment[0]:assignment.name):(referenceDefects[vegetable]||[])[index%((referenceDefects[vegetable]||[]).length||1)]||"Review capture";
  const severity=assignment?(Array.isArray(assignment)?assignment[2]:assignment.severity):"Low";
  const color=severity==="High"?"#d84a43":severity==="Medium"?"#d69a27":"#668d73";
  const position=[{x:18,y:20,w:30,h:34},{x:52,y:18,w:28,h:32},{x:28,y:50,w:32,h:30},{x:58,y:48,w:27,h:32},{x:17,y:42,w:28,h:34}][index%5];
  const photoNumber=(photo.slot??index)+1;
  return `<article class="reference-card captured-reference-card"><div class="reference-thumbnail captured-reference-thumbnail"><img src="${escapeHtml(photo.dataUrl)}" alt="Capture ${photoNumber} with illustrative ${escapeHtml(defectName)} marker"><span class="reference-demo-box" style="--reference-mark-x:${position.x}%;--reference-mark-y:${position.y}%;--reference-mark-w:${position.w}%;--reference-mark-h:${position.h}%;--reference-mark-color:${color}"><span>DEMO · ${escapeHtml(defectName)}</span></span></div><div class="reference-card-copy"><strong>${escapeHtml(defectName)}</strong><small>Capture ${photoNumber} · sample label, not image detection</small></div></article>`;
}
function referenceCardMarkup(vegetable,defect,index){
  const shape=vegetable==="Tomato"?"tomato":vegetable==="Green Chilli"?"chilli":vegetable==="Potato"?"potato":"onion";
  return `<article class="reference-card"><div class="reference-thumbnail"><span class="reference-produce ${shape}"></span><i class="reference-defect-mark" style="top:${35+(index%3)*12}%;left:${42+(index%2)*18}%"></i></div><div class="reference-card-copy"><strong>${escapeHtml(defect)}</strong><small>Illustrative ${escapeHtml(vegetable.toLowerCase())} visual reference</small></div></article>`;
}
function renderInspectionReferences(vegetable=$("#inspectionReferenceSelect")?.value||"Onion",photos=photoSamples.filter(Boolean),defects=referenceDefects[vegetable]||[]){
  const hasPhotos=photos.length>0;
  $("#inspectionReferenceTitle").textContent=`${vegetable} defect guide${hasPhotos?` · ${photos.length} capture${photos.length===1?"":"s"}`:""}`;
  $("#inspectionReferenceNote").textContent=hasPhotos
    ?"Captured images are shown in demo-labeled defect boxes. Markers are illustrative and do not come from image recognition."
    :"Illustrative visual guide for inspector review; these cards are not image detections.";
  $("#inspectionReferenceGrid").innerHTML=hasPhotos
    ?photos.map((photo,index)=>referenceCaptureCardMarkup(vegetable,photo,index,defects)).join("")
    :(referenceDefects[vegetable]||[]).map((defect,index)=>referenceCardMarkup(vegetable,defect,index)).join("");
}
function renderVegetableLibrary(){
  const vegetableInfo={
    Onion:["Bulb vegetable","Medium to large bulbs; size depends on local grade specification","Firmness, dry neck, intact skin and absence of soft rot","A: firm / clean · B: minor blemish · C: visible damage"],
    Tomato:["Fruit vegetable","Small, medium and large fruit classes; size depends on local grade specification","Ripeness, firmness, skin integrity and uniform colour","A: sound / uniform · B: minor cracks · C: significant damage"],
    "Green Chilli":["Fresh pepper","Short and long cultivars; compare like varieties","Freshness, colour, firm skin and intact stem","A: fresh / uniform · B: mild shrivel · C: decay or severe damage"],
    Potato:["Tuber vegetable","Small, medium and large tubers; size depends on local grade specification","Firmness, skin condition, sprouting and green discolouration","A: sound / clean · B: minor surface marks · C: decay or severe damage"]
  };
  $("#vegetableCards").innerHTML=data.vegetables.map(vegetable=>{
    const info=vegetableInfo[vegetable];
    const shape=vegetable==="Tomato"?"tomato":vegetable==="Green Chilli"?"chilli":vegetable==="Potato"?"potato":"onion";
    return `<article class="vegetable-card"><div class="reference-thumbnail"><span class="reference-produce ${shape}"></span></div><h2>${escapeHtml(vegetable)}</h2><p>${escapeHtml(info[0])} · Illustrative reference profile</p><strong class="eyebrow">SIZE CHARACTERISTICS</strong><p>${escapeHtml(info[1])}</p><strong class="eyebrow">QUALITY PARAMETERS</strong><p>${escapeHtml(info[2])}</p><strong class="eyebrow">EXAMPLE GRADE GUIDE</strong><p>${escapeHtml(info[3])}</p><strong class="eyebrow">COMMON DEFECTS</strong><ul>${referenceDefects[vegetable].slice(0,4).map(defect=>`<li>${escapeHtml(defect)}</li>`).join("")}</ul><button class="text-button" data-open-reference="${escapeHtml(vegetable)}">View visual defect guide <i data-lucide="arrow-up-right"></i></button><button class="secondary-button" data-inspect-vegetable="${escapeHtml(vegetable)}">Start demo inspection</button></article>`;
  }).join("");
  lucide.createIcons();
}
function renderAlerts(){
  const category=$("#alertCategory")?.value||"all";
  const readFilter=$("#alertReadFilter")?.value||"all";
  const alerts=data.notifications.filter(item=>(category==="all"||item.category===category)&&
    (readFilter==="all"||(readFilter==="read")===Boolean(item.read)));
  $("#alertList").innerHTML=alerts.map(item=>{const index=data.notifications.indexOf(item);return `<article class="alert-item ${item.read?"":"unread"}"><div class="alert-symbol"><i data-lucide="${item.category==="storage"?"thermometer":item.category==="verification"?"badge-check":item.category==="quality"?"triangle-alert":"clipboard-check"}"></i></div><div class="alert-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.detail)} · ${escapeHtml(item.category||"inspection")} · ${escapeHtml(item.severity)}</small></div><div class="alert-item-actions"><button class="secondary-button" data-alert-detail="${index}">Details</button><button class="text-button" data-alert-toggle="${index}">${item.read?"Mark unread":"Mark read"}</button></div></article>`}).join("")||'<article class="panel empty-state">No alerts match these filters.</article>';
  const unread=data.notifications.filter(item=>!item.read).length;
  $("#sidebarAlertCount").textContent=unread;
  $("#sidebarAlertCount").hidden=!unread;
  $(".notification-trigger span").hidden=!unread;
  lucide.createIcons();
}
function renderDisputes(){
  $("#disputeGrid").innerHTML=disputeRecords.map(record=>`<article class="dispute-card"><div class="verification-card-head"><span class="status-badge ${record.status==="Resolved"?"status-inspected":record.status==="Open"?"status-review":"status-pending"}">${escapeHtml(record.status)}</span><span class="demo-pill">Sample record</span></div><h3>${escapeHtml(record.id)}</h3><p>${escapeHtml(record.vegetable)} · ${escapeHtml(record.batch)}</p><p>${escapeHtml(record.reason)}</p><div class="verification-meta"><div><span>Buyer</span><strong>${escapeHtml(record.buyer)}</strong></div><div><span>Seller</span><strong>${escapeHtml(record.seller)}</strong></div></div><button class="secondary-button" data-dispute-detail="${escapeHtml(record.id)}"><i data-lucide="file-search"></i> Review evidence</button></article>`).join("");
  lucide.createIcons();
}
function renderStorageTimeline(batchId){
  const row=data.storage.find(item=>item.batch===batchId)||data.storage[0];
  $("#storageTimeline").innerHTML=row.days.map((score,index)=>`<div class="timeline-day"><strong>Day ${index+1}</strong><span>${score} illustrative quality</span><span>${row.temp}°C · ${row.humidity}% RH</span></div>`).join("");
}
function showBatchDetails(batchId){
  const currentInspection=currentInspectionResult?.batch_id===batchId?currentInspectionResult:null;
  const batch=data.batches.find(item=>item.id===batchId)||(currentInspection?{id:batchId,vegetable:currentInspection.detected_vegetable,quantity:currentInspection.quantity,supplier:currentInspection.inspector,grade:currentInspection.quality_grade,status:"Pending",location:currentInspection.location}:null);
  if(!batch){toast("Batch record not found");return}
  const inspections=data.inspections.filter(item=>item.batch===batchId||item.batch_id===batchId);
  if(currentInspection&&!inspections.some(item=>item.inspection_id===currentInspection.inspection_id))inspections.unshift(currentInspection);
  const summaries=[["Quantity",`${batch.quantity} kg`],["Quality grade",batch.grade],["Inspection count",inspections.length],["Pre-dispatch review",batch.status==="Pending"?"Pending":"Available"]];
  $("#batchDetailContent").innerHTML=`<article class="panel"><div class="panel-head"><div><p class="eyebrow">BATCH DETAIL · SAMPLE RECORD</p><h2>${escapeHtml(batch.id)} · ${escapeHtml(batch.vegetable)}</h2><p class="section-note">${escapeHtml(batch.supplier)} · ${escapeHtml(batch.location||"Location not specified")}</p></div><span class="status-badge ${statusClass(batch.status)}">${escapeHtml(batch.status)}</span></div><div class="detail-summary-grid">${summaries.map(([label,value])=>`<div class="detail-summary-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join("")}</div><div class="toolbar"><button class="primary-button" data-batch-qr="${escapeHtml(batch.id)}"><i data-lucide="qr-code"></i> Open QR record</button><button class="secondary-button" data-batch-report="${escapeHtml(batch.id)}"><i data-lucide="printer"></i> Print batch report</button><button class="secondary-button" data-create-dispute="${escapeHtml(batch.id)}"><i data-lucide="scale"></i> Record quality dispute</button></div></article><article class="panel result-section"><div class="panel-head"><div><p class="eyebrow">BATCH HISTORY</p><h2>Linked inspection records</h2></div></div><div class="table-scroll"><table><thead><tr><th>Inspection</th><th>Date</th><th>Grade</th><th>Score</th><th>Status</th></tr></thead><tbody>${inspections.map(item=>`<tr><td>${escapeHtml(item.id||item.inspection_id)}</td><td>${escapeHtml(item.date||new Date(item.inspection_timestamp).toLocaleString())}</td><td>${escapeHtml(item.grade||item.quality_grade)}</td><td>${escapeHtml(item.score??item.quality_score)}</td><td>${escapeHtml(item.status||item.result_status)}</td></tr>`).join("")||'<tr><td colspan="5">No inspection records linked to this batch.</td></tr>'}</tbody></table></div></article>`;
  switchView("batch-detail");
  lucide.createIcons();
}
function showStorageDetails(batchId){
  const row=data.storage.find(item=>item.batch===batchId);
  if(!row){toast("Storage unit record not found");return}
  const temperature=row.temp>18?"High":row.temp<5?"Low":"Within illustrative range";
  const humidity=row.humidity>85?"High":row.humidity<55?"Low":"Within illustrative range";
  const guidance={Onion:"Keep the crop dry with suitable airflow and avoid condensation.",Tomato:"Use crop-appropriate temperature and ventilation; check ripeness during storage.", "Green Chilli":"Reduce surface moisture and inspect frequently for shrivelling or decay.",Potato:"Store in a dark, ventilated area and monitor for greening and sprouting."};
  const summaries=[["Stored vegetable",row.vegetable],["Capacity used",row.capacity],["Temperature",`${row.temp}°C · ${temperature}`],["Humidity",`${row.humidity}% RH · ${humidity}`],["Current sample quality",`${row.quality}/100`],["Storage duration",`${row.days.length} days`],["Batch ID",row.batch],["Quality change",`${row.days[0]-row.days.at(-1)} points`]];
  $("#storageDetailContent").innerHTML=`<article class="panel"><div class="panel-head"><div><p class="eyebrow">STORAGE UNIT · ILLUSTRATIVE MONITORING</p><h2>${escapeHtml(row.unit)} · ${escapeHtml(row.batch)}</h2><p class="section-note">${escapeHtml(row.vegetable)} · Simulated sensor values; no sensor is connected.</p></div><span class="risk-level">${escapeHtml(row.risk)} risk</span></div><div class="detail-summary-grid">${summaries.map(([label,value])=>`<div class="detail-summary-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join("")}</div><div class="storage-recommendation"><strong>Illustrative preservation suggestion</strong><p>${escapeHtml(guidance[row.vegetable]||"Maintain appropriate storage conditions and inspect the crop regularly.")}</p><small>Confirm any storage decision with local crop guidance and calibrated instruments.</small></div></article><article class="panel result-section"><div class="panel-head"><div><p class="eyebrow">HISTORICAL QUALITY</p><h2>Condition timeline</h2></div></div><div class="storage-timeline">${row.days.map((score,index)=>`<div class="timeline-day"><strong>Day ${index+1}</strong><span>${score} demo quality</span><span>${row.temp}°C · ${row.humidity}% RH</span></div>`).join("")}</div></article><article class="panel result-section"><div class="panel-head"><div><p class="eyebrow">IMAGE INSPECTION REPORTS</p><h2>Linked scan reports</h2><p class="section-note">Demo analysis only; the app is not connected to a vision model.</p></div><span class="demo-pill">Demo data</span></div><div class="storage-ai-report-list">${storageInspectionReportMarkup(row.batch)}</div></article>`;
  switchView("storage-details");
}

function openModal(title,body){
  $("#modalTitle").textContent=title;$("#modalBody").innerHTML=body;$("#modalBackdrop").hidden=false;lucide.createIcons();
}
function closeModal(){$("#modalBackdrop").hidden=true}
function openStorageReportModal(){
  if(!currentInspectionResult){toast("Run a demo inspection before linking its report");return}
  if(!data.storage.length){toast("No monitored storage batches are available");return}
  const options=data.storage.map(row=>`<option value="${escapeHtml(row.batch)}" ${row.batch===currentInspectionResult.batch_id?"selected":""}>${escapeHtml(row.batch)} · ${escapeHtml(row.vegetable)} · ${escapeHtml(row.unit)}</option>`).join("");
  openModal("Link report to Storage Monitoring",`<form id="storageReportForm"><p class="section-note">Choose the monitored batch where this inspection report should appear. This is a demo analysis, not a real AI result.</p><label>Storage batch<select name="batch" required>${options}</select></label><div class="modal-actions"><button type="button" class="secondary-button" id="cancelModal">Cancel</button><button class="primary-button" type="submit">Link report</button></div></form>`);
}

document.addEventListener("click",e=>{
  const nav=e.target.closest("[data-view]");
  if(nav){
    const view=nav.dataset.view;switchView(view,nav.dataset.scrollTo);
    if(nav.dataset.scrollTo){
      $$(".nav-item").forEach(item=>item.classList.remove("active"));
      nav.classList.add("active");
    }
  }
  if(e.target.closest("#menuButton"))$("#sidebar").classList.toggle("open");
  if(e.target.closest("#collapseSidebarButton"))document.body.classList.toggle("sidebar-collapsed");
  if(e.target.closest("#closeModal"))closeModal();
  if(e.target.closest("#createBatchButton")){
    openModal("Create batch",`<form id="batchForm"><div class="form-grid"><label>Batch ID<input name="id" value="BAT-2026-015" required></label><label>Vegetable<select name="vegetable"><option>Onion</option><option>Tomato</option><option>Green Chilli</option><option>Potato</option></select></label><label>Quantity (kg)<input name="quantity" type="number" min="1" value="200" required></label><label>Supplier<input name="supplier" value="New supplier" required></label><label class="full">Location<input name="location" value="Procurement centre" required></label></div><div class="modal-actions"><button type="button" class="secondary-button" id="cancelModal">Cancel</button><button class="primary-button" type="submit">Create batch</button></div></form>`);
  }
  if(e.target.closest("#cancelModal"))closeModal();
  if(e.target.closest("#newDisputeButton")||e.target.closest("[data-create-dispute]")){
    const batchId=e.target.closest("[data-create-dispute]")?.dataset.createDispute||data.batches[0]?.id||"";
    openModal("Record quality dispute",`<form id="disputeForm"><div class="form-grid"><label>Batch reference<select name="batch">${data.batches.map(row=>`<option ${row.id===batchId?"selected":""}>${escapeHtml(row.id)}</option>`).join("")}</select></label><label>Inspection reference<input name="inspection" value="INSP-1048" required></label><label>Buyer<input name="buyer" value="Buyer representative" required></label><label>Seller<input name="seller" value="Supplier representative" required></label><label class="full">Dispute reason<input name="reason" placeholder="Describe the quality concern" required></label></div><div class="modal-actions"><button type="button" class="secondary-button" id="cancelModal">Cancel</button><button class="primary-button" type="submit">Save dispute record</button></div></form>`);
  }
  if(e.target.closest("#markAllReadButton")){
    const previous=data.notifications.map(item=>Boolean(item.read));
    data.notifications.forEach(item=>{item.read=true});
    if(!persistDemoData("vegai-alerts",data.notifications,"Could not save alert updates")){
      data.notifications.forEach((item,index)=>{item.read=previous[index]});
      return;
    }
    renderAlerts();
    toast("All alerts marked as read");
  }
  if(e.target.closest("[data-alert-toggle]")){
    const item=data.notifications[Number(e.target.closest("[data-alert-toggle]").dataset.alertToggle)];
    if(item){
      const previous=Boolean(item.read);item.read=!previous;
      if(persistDemoData("vegai-alerts",data.notifications,"Could not save alert updates"))renderAlerts();
      else item.read=previous;
    }
  }
  if(e.target.closest("[data-alert-detail]")){
    const item=data.notifications[Number(e.target.closest("[data-alert-detail]").dataset.alertDetail)];
    if(item)openModal("Alert details",`<p><strong>${escapeHtml(item.title)}</strong></p><p>${escapeHtml(item.detail)}</p><p>Category: ${escapeHtml(item.category||"inspection")} · Priority: ${escapeHtml(item.severity)}</p><p>This is an illustrative alert, not a sensor or live service notification.</p><div class="modal-actions"><button class="primary-button" id="cancelModal">Close</button></div>`);
  }
  if(e.target.closest("[data-batch-detail]"))showBatchDetails(e.target.closest("[data-batch-detail]").dataset.batchDetail);
  if(e.target.closest("[data-storage-detail]"))showStorageDetails(e.target.closest("[data-storage-detail]").dataset.storageDetail);
  if(e.target.closest("[data-batch-qr]")){
    const batchId=e.target.closest("[data-batch-qr]").dataset.batchQr;
    switchView("qr");$("#qrBatchSelect").value=batchId;updateQr();
  }
  if(e.target.closest("[data-batch-report]"))window.print();
  if(e.target.closest("[data-dispute-detail]")){
    const item=disputeRecords.find(row=>row.id===e.target.closest("[data-dispute-detail]").dataset.disputeDetail);
    if(item)openModal("Dispute evidence review",`<p><strong>${escapeHtml(item.id)}</strong> · ${escapeHtml(item.status)}</p><p>${escapeHtml(item.vegetable)} · Batch ${escapeHtml(item.batch)} · Inspection ${escapeHtml(item.inspection)}</p><p>${escapeHtml(item.reason)}</p><p>Original image and inspection fields are sample evidence only.</p><div class="modal-actions"><button class="secondary-button" id="cancelModal">Close</button><button class="primary-button" id="resolveDispute" data-dispute-id="${escapeHtml(item.id)}">Mark resolved</button></div>`);
  }
  if(e.target.closest("#resolveDispute")){
    const item=disputeRecords.find(row=>row.id===e.target.closest("#resolveDispute").dataset.disputeId);
    if(item){
      const previous=item.status;item.status="Resolved";
      if(!persistDemoData("vegai-disputes",disputeRecords,"Could not save dispute update")){item.status=previous;return}
      closeModal();renderDisputes();toast("Dispute marked resolved locally");
    }
  }
  if(e.target.closest("[data-open-reference]")){
    const vegetable=e.target.closest("[data-open-reference]").dataset.openReference;
    openModal(`${vegetable} visual defect guide`,`<p>Illustrative visual guide for human reference only. These graphics do not analyze or classify uploaded images.</p><div class="reference-grid">${referenceDefects[vegetable].map((defect,index)=>referenceCardMarkup(vegetable,defect,index)).join("")}</div>`);
  }
  if(e.target.closest("[data-inspect-vegetable]")){
    preferredVegetable=e.target.closest("[data-inspect-vegetable]").dataset.inspectVegetable;
    switchView("inspection");
    $("#inspectionReferenceSelect").value=preferredVegetable;
    renderInspectionReferences(preferredVegetable);
  }
  if(e.target.closest("[data-dataset-reports]")){
    openDatasetReports(e.target.closest("[data-dataset-reports]").dataset.datasetReports);
  }
  if(e.target.closest("[data-dataset-label]")){
    const category=e.target.closest("[data-dataset-label]").dataset.datasetLabel;
    openModal("Sample dataset labels",`<p><strong>${escapeHtml(category)}</strong> demonstration images are represented by summary counts only.</p><p>No image annotation or model training runs in this prototype.</p><div class="modal-actions"><button class="primary-button" id="cancelModal">Close</button></div>`);
  }
  if(e.target.closest("[data-dataset-id]")){
    const item=uploadedDataset.find(row=>row.id===e.target.closest("[data-dataset-id]").dataset.datasetId);
    if(item)openModal("Image label review",`<div class="dataset-review-preview"><img src="${item.dataUrl}" alt="${escapeHtml(item.name)}"></div><form id="datasetLabelForm" data-dataset-id="${item.id}"><label>Vegetable category<select name="category" id="datasetLabelCategory">${data.vegetables.map(vegetable=>`<option ${item.category===vegetable?"selected":""}>${escapeHtml(vegetable)}</option>`).join("")}</select></label><label>Defect label<select name="label"><option>Unclassified</option>${referenceDefects[item.category||"Onion"].map(defect=>`<option ${item.label===defect?"selected":""}>${escapeHtml(defect)}</option>`).join("")}</select></label><div class="modal-actions"><button type="button" class="secondary-button" id="cancelModal">Cancel</button><button class="primary-button" type="submit">Save label</button></div></form>`);
  }
  if(e.target.closest("#browseButton"))$("#imageInput").click();
  if(e.target.closest("#replaceButton"))$("#imageInput").click();
  if(e.target.closest("#removeButton")){
    photoSamples[activePhotoIndex]=null;
    $("#analysisResult").hidden=true;
    $("#inspectionReferencePanel").hidden=true;
    currentInspectionResult=null;
    refreshInspectionState();
    renderPhotoSlots();
  }
  const photoSlot=e.target.closest("[data-photo-slot]");
  if(photoSlot)selectPhotoSlot(Number(photoSlot.dataset.photoSlot));
  if(e.target.closest("#cameraButton"))startCamera();
  if(e.target.closest("#externalCameraButton"))showExternalCameras();
  if(e.target.closest("#mobilePairButton"))startMobilePairing();
  if(e.target.closest("#cancelMobilePairingButton")){
    clearMobilePairing(true,true).then(success=>{
      if(success)toast("Mobile camera pairing cancelled");
    });
  }
  if(e.target.closest("#copyMobilePairingLinkButton")){
    if(!activeMobilePairing)return;
    if(!navigator.clipboard?.writeText){
      toast("Clipboard access is unavailable in this browser");
      return;
    }
    navigator.clipboard.writeText(activeMobilePairing.pairUrl)
      .then(()=>toast("Mobile pairing link copied"))
      .catch(error=>toast(`Could not copy pairing link: ${error.message}`));
  }
  if(e.target.closest("#cameraCancelButton")){stopCamera();renderPhotoSlots()}
  if(e.target.closest("#retakeButton"))startCamera();
  if(e.target.closest("#captureButton"))captureCameraImage();
  if(e.target.closest("#printInspectionButton"))window.print();
  if(e.target.closest("#viewInspectionHistoryButton"))switchView("history");
  if(e.target.closest("#viewResultBatchButton"))showBatchDetails(currentInspectionResult?.batch_id);
  if(e.target.closest("#startNewInspectionButton")){resetUpload();switchView("inspection")}
  if(e.target.closest("#searchButton"))switchView("history");
  if(e.target.closest("#printReportButton")||e.target.closest(".report-action"))window.print();
  if(e.target.closest("#printQrButton"))window.print();
  if(e.target.closest("#generateQrButton"))generateQr();
  if(e.target.closest("#exportAnalyticsButton")){
    const rows=getFilteredAnalysisReports().map(item=>{
      return {
        inspection:item.id||item.inspection_id,
        vegetable:item.detected_vegetable||item.vegetable,
        batch:item.batch_id||item.batch,
        grade:item.quality_grade||item.grade,
        score:item.quality_score??item.score,
        total_classified_items:item.total_classified_items??item.metrics?.total_classified_items??"",
        count_basis:item.count_basis??item.metrics?.count_basis??"unavailable",
        characteristic_counts:JSON.stringify(item.characteristic_counts||item.metrics?.characteristic_counts||{}),
        characteristic_percentages:JSON.stringify(item.characteristic_percentages||item.metrics?.characteristic_percentages||{}),
        weighted_defect_score:item.weighted_defect_score??item.metrics?.weighted_defect_score??"",
        status:item.result_status,
        date:item.inspection_timestamp
      };
    });
    downloadCsv("vegai-inspection-analytics.csv",rows);
  }
  if(e.target.closest("#saveSettingsButton")){
    const settings=$$("#settings-view input[type='checkbox']").map((input,index)=>({index,enabled:input.checked}));
    if(persistDemoData("vegai-settings",settings,"Could not save preferences to browser storage"))toast("Preferences saved in this browser");
  }
  if(e.target.closest("#chooseProfilePhoto"))$("#profilePhotoInput").click();
  if(e.target.closest("#removeProfilePhoto")){
    profilePhotoData=null;
    renderProfileAvatars($("#profileForm").elements.name.value);
    toast("Photo removed from preview. Save profile to keep the change.");
  }
  if(e.target.closest("#newVerificationButton"))openModal("New pre-dispatch verification",`<form id="verificationForm"><div class="form-grid"><label>Buyer<input name="buyer" value="Buyer name" required></label><label>Seller<input name="seller" value="Seller name" required></label><label>Batch<select name="batch">${data.batches.map(row=>`<option>${escapeHtml(row.id)}</option>`).join("")}</select></label><label>Inspector<input name="inspector" value="Arjun Rao" required></label></div><div class="modal-actions"><button type="button" class="secondary-button" id="cancelModal">Cancel</button><button class="primary-button" type="submit">Save verification record</button></div></form>`);
  if(e.target.closest("[data-verification-decision]")){
    const button=e.target.closest("[data-verification-decision]");
    const record=verificationRecords.find(item=>item.batch===button.dataset.verificationBatch);
    if(record){
      const previous=record.status;record.status=button.dataset.verificationDecision;
      if(!persistDemoData("vegai-verifications",verificationRecords,"Could not save verification status")){record.status=previous;return}
      renderVerification();toast(`Verification marked ${record.status.toLowerCase()}`);
    }
  }
  if(e.target.closest(".view-verification")){
    const record=verificationRecords.find(item=>item.batch===e.target.closest(".view-verification").dataset.verificationBatch);
    if(record)openModal("Verification evidence",`<p><strong>Batch:</strong> ${escapeHtml(record.batch)} · ${escapeHtml(record.vegetable)} · ${escapeHtml(record.grade)}</p><p><strong>Buyer:</strong> ${escapeHtml(record.buyer)} · <strong>Seller:</strong> ${escapeHtml(record.seller)}</p><p><strong>Inspector:</strong> ${escapeHtml(record.inspector)} · <strong>Status:</strong> ${escapeHtml(record.status)}</p><p>Sample evidence record. Photo overlays and quality metrics in this prototype are illustrative.</p><div class="modal-actions"><button class="secondary-button" id="cancelModal">Close</button>${record.status==="Pending"?`<button class="primary-button" data-verification-decision="Verified" data-verification-batch="${escapeHtml(record.batch)}">Approve</button>`:""}</div>`);
  }
  if(e.target.closest("[data-batch]"))openModal("Batch details",`<div class="form-grid"><label>Batch ID<input value="${e.target.closest("[data-batch]").dataset.batch}" readonly></label><label>Status<select><option>Inspected</option><option>Pending</option><option>Review</option></select></label></div><div class="modal-actions"><button class="secondary-button" id="cancelModal">Close</button><button class="primary-button" id="saveBatch">Save changes</button></div>`);
  if(e.target.closest("#saveBatch")){closeModal();toast("Batch changes saved")}
  if(e.target.closest("[data-mark-reviewed]")){
    const button=e.target.closest("[data-mark-reviewed]");
    markInspectionReviewed(button.dataset.markReviewed,button);
  }
  if(e.target.closest("[data-inspection]"))showInspectionDetails(e.target.closest("[data-inspection]").dataset.inspection);
  if(e.target.closest("[data-inspection-pdf]"))downloadInspectionPdf(e.target.closest("[data-inspection-pdf]").dataset.inspectionPdf);
  if(e.target.closest("#printInspection"))window.print();
});
document.addEventListener("change",e=>{
  if(e.target.id==="inspectionMode"){
    currentInspectionResult=null;
    $("#analysisResult").hidden=true;
    $("#inspectionReferencePanel").hidden=true;
    updateInspectionLocation();
    updatePhotoWorkflow();
  }
  if(e.target.id==="inspectorRole")updatePhotoWorkflow();
  if(e.target.id==="inspectionReferenceSelect")renderInspectionReferences(e.target.value);
  if(["batchGradeFilter","batchStatusFilter","batchSort"].includes(e.target.id))renderBatches();
  if(["historyVegetable","historyReviewStatus","historyStatus","historyFromDate","historyToDate","historySort"].includes(e.target.id))renderHistory();
  if(e.target.id==="alertCategory"||e.target.id==="alertReadFilter")renderAlerts();
  if(e.target.id==="datasetUpload")readDatasetImages(e.target.files);
  if(e.target.id==="datasetLabelCategory"){
    const form=e.target.closest("#datasetLabelForm");
    const label=$("select[name='label']",form);
    label.innerHTML=`<option>Unclassified</option>${referenceDefects[e.target.value].map(defect=>`<option>${escapeHtml(defect)}</option>`).join("")}`;
  }
});

document.addEventListener("submit",e=>{
  if(e.target.id==="storageReportForm"){
    e.preventDefault();
    const batch=new FormData(e.target).get("batch");
    const report=currentInspectionResult;
    if(!report||!data.storage.some(row=>row.batch===batch)){toast("Choose a valid monitored batch for this report");return}
    if(!data.inspections.some(item=>item.id===report.inspection_id||item.inspection_id===report.inspection_id)){
      toast("Save the inspection report before linking it to storage");return;
    }
    const previousLinks=storageInspectionLinks.slice();
    const existingIndex=storageInspectionLinks.findIndex(link=>link.inspectionId===report.inspection_id);
    const link={batch,inspectionId:report.inspection_id,linkedAt:new Date().toISOString()};
    if(existingIndex>=0)storageInspectionLinks[existingIndex]=link;
    else storageInspectionLinks.unshift(link);
    if(!persistDemoData("vegai-storage-inspection-links",storageInspectionLinks,"Could not save this storage report link")){
      storageInspectionLinks.splice(0,storageInspectionLinks.length,...previousLinks);return;
    }
    closeModal();
    switchView("storage");
    $("#storageBatchSelect").value=batch;
    $("#storageBatchSelect").dispatchEvent(new Event("change"));
    toast("Demo inspection report linked to Storage Monitoring");
  }
  if(e.target.id==="verificationForm"){
    e.preventDefault();
    const form=new FormData(e.target);
    const batch=data.batches.find(row=>row.id===form.get("batch"));
    if(!batch){toast("Select a valid batch for verification");return}
    const record=verificationRecords.find(item=>item.batch===batch.id);
    const values={batch:batch.id,vegetable:batch.vegetable,seller:form.get("seller"),buyer:form.get("buyer"),inspector:form.get("inspector"),status:"Pending",grade:batch.grade};
    const previous=record?{...record}:null;
    if(record)Object.assign(record,values);else verificationRecords.unshift(values);
    if(!persistDemoData("vegai-verifications",verificationRecords,"Could not save verification record")){
      if(record)Object.assign(record,previous);else verificationRecords.shift();
      return;
    }
    closeModal();renderVerification();toast("Pre-dispatch verification added");
  }
  if(e.target.id==="batchForm"){
    e.preventDefault();const form=new FormData(e.target);
    data.batches.unshift({id:form.get("id"),vegetable:form.get("vegetable"),quantity:Number(form.get("quantity")),supplier:form.get("supplier"),grade:"Pending",status:"Pending",location:form.get("location")});
    const saved=saveData();closeModal();renderBatches();populateQr();
    if(saved)toast("Batch created and saved locally");
  }
  if(e.target.id==="inspectionForm"){
    e.preventDefault();
    if(!e.target.checkValidity()){e.target.reportValidity();return}
    runInspection();
  }
  if(e.target.id==="disputeForm"){
    e.preventDefault();
    const form=new FormData(e.target);
    const batch=data.batches.find(row=>row.id===form.get("batch"));
    disputeRecords.unshift({id:`DSP-${new Date().getFullYear()}-${String(Date.now()).slice(-3)}`,batch:form.get("batch"),inspection:form.get("inspection"),vegetable:batch?.vegetable||"Unknown",buyer:form.get("buyer"),seller:form.get("seller"),status:"Open",reason:form.get("reason")});
    if(!persistDemoData("vegai-disputes",disputeRecords,"Could not save dispute record")){disputeRecords.shift();return}
    closeModal();renderDisputes();toast("Dispute record saved in this browser");
  }
  if(e.target.id==="datasetLabelForm"){
    e.preventDefault();
    const item=uploadedDataset.find(row=>row.id===e.target.dataset.datasetId);
    if(item){
      const form=new FormData(e.target);
      item.category=form.get("category");item.label=form.get("label");item.verified=true;
      closeModal();renderDataset();toast("Image label verified locally");
    }
  }
  if(e.target.id==="profileForm"){
    e.preventDefault();
    const profile=Object.fromEntries(new FormData(e.target));
    profile.photo=profilePhotoData;
    try{
      localStorage.setItem("vegai-profile",JSON.stringify(profile));
      $(".profile strong").textContent=profile.name;
      $(".profile span").textContent=profile.role;
      renderProfileAvatars(profile.name);
      toast("Profile saved in this browser");
    }catch(error){toast("Could not save profile to browser storage")}
  }
  if(e.target.id==="loginForm"){
    e.preventDefault();
    if(!e.target.reportValidity())return;
    switchView("dashboard");toast("Demo sign-in complete · no server authentication");
  }
  if(e.target.id==="registerForm"){
    e.preventDefault();
    const form=new FormData(e.target);
    if(form.get("password")!==form.get("confirmPassword")){toast("Passwords do not match");return}
    if(!e.target.reportValidity())return;
    const profile={name:form.get("name"),email:form.get("email"),phone:form.get("phone"),role:form.get("role"),organization:"",photo:null};
    try{
      localStorage.setItem("vegai-profile",JSON.stringify(profile));
      profilePhotoData=null;
      $(".profile strong").textContent=profile.name;$(".profile span").textContent=profile.role;renderProfileAvatars(profile.name);
    }catch(error){toast("Could not save profile to browser storage");return}
    switchView("dashboard");toast("Demo profile created locally");
  }
  if(e.target.id==="forgotPasswordForm"){
    e.preventDefault();
    if(e.target.reportValidity())toast("Demo only: recovery email was not sent");
  }
  if(e.target.id==="passwordForm"){
    e.preventDefault();
    const form=new FormData(e.target);
    if(form.get("newPassword")!==form.get("confirmPassword")){toast("New passwords do not match");return}
    if(e.target.reportValidity())toast("Demo only: password was not changed");
  }
});

function switchView(view,scrollTarget=null){
  const target=$(`#${view}-view`);
  if(!target){toast("This workspace section is unavailable");return}
  destroyCharts();
  $$(".view").forEach(v=>v.classList.remove("active"));target.classList.add("active");
  document.body.classList.toggle("public-mode",["landing","login","register","forgot-password"].includes(view));
  const titles={dashboard:["Quality Overview","Live inspection records · unsupported data is marked unavailable"],inspection:["AI Vegetable Inspection","Real model output only · no simulated predictions"],analytics:["Analytics & Reports","Live metrics from completed inspections"],storage:["Storage Monitoring","Illustrative conditions · no live sensors"],"storage-details":["Storage Unit Details","Sample historical condition records"],batches:["Batch Management","Procurement and batch records"],"batch-detail":["Batch Details","Inspection history and pre-dispatch review"],history:["Inspection History","SQLite-backed inspection records"],reports:["Inspection Reports","Saved reports linked to completed inspections"],verification:["Human Verification","Buyer and seller evidence records"],disputes:["Quality Disputes","Sample buyer–seller review cases"],qr:["QR Batch Records","QR links open completed inspection reports"],dataset:["Dataset Management","Illustrative labels · no model training"],vegetables:["Vegetable Reference Library","Supported produce and visual guides"],alerts:["Alerts & Notifications","Local demonstration alerts"],profile:["User Profile","Local browser profile"],settings:["Settings","Local preferences and demo security"],landing:["VegAI · Quality Intelligence","Smart inspection. Better harvest."],login:["Demo sign in","Frontend-only access"],register:["Create profile","Local demonstration profile"],"forgot-password":["Password recovery","No email service is connected"]};
  const activeNav=view==="batch-detail"?"batches":view==="storage-details"?"storage":view;
  $$(".nav-item").forEach(n=>n.classList.toggle("active",n.dataset.view===activeNav&&!n.dataset.scrollTo));
  $("#pageTitle").textContent=titles[view]?.[0]||"VegAI";$("#pageSubtitle").textContent=titles[view]?.[1]||"";$("#breadcrumbs").textContent=`VegAI / ${titles[view]?.[0]||"Workspace"}`;$("#sidebar").classList.remove("open");
  if(view==="dashboard"){renderOverview();refreshLiveInspectionData()}
  if(view==="analytics"){renderAnalytics();refreshLiveInspectionData()}
  if(view==="storage")renderStorage();
  if(view==="batches")renderBatches();
  if(view==="history"){renderHistory();refreshLiveInspectionData()}
  if(view==="reports"){renderReports();refreshLiveInspectionData()}
  if(view==="verification")renderVerification();
  if(view==="qr"){populateQr();refreshLiveInspectionData()}
  if(view==="dataset")renderDataset();
  if(view==="vegetables")renderVegetableLibrary();
  if(view==="alerts")renderAlerts();
  if(view==="disputes")renderDisputes();
  const scrollTargetElement=scrollTarget?document.getElementById(scrollTarget):null;
  if(scrollTargetElement)requestAnimationFrame(()=>scrollTargetElement.scrollIntoView({behavior:"smooth",block:"start"}));
  else window.scrollTo({top:0,behavior:"smooth"});
}

function resetUpload(){
  void clearMobilePairing(true,false);
  stopCamera();
  currentInspectionResult=null;
  preferredVegetable=null;
  photoSamples=Array(photoSlotCount).fill(null);
  activePhotoIndex=0;
  $("#imagePreview").src="";$("#imageInput").value="";
  $("#analysisResult").hidden=true;$("#identificationCard").hidden=true;
  $("#inspectionReferencePanel").hidden=true;
  $("#inspectionMode").value="individual";
  $("#inspectionLocation").dataset.userEdited="";
  $("#inspectorRole").value="";
  updateInspectionLocation();
  renderPhotoSlots();
}
$("#imageInput")?.addEventListener("change",e=>{
  const file=e.target.files[0];if(!file)return;
  if(!file.type.startsWith("image/")){e.target.value="";toast("Choose a valid image file");return}
  if(file.size>10*1024*1024){e.target.value="";toast("Image exceeds 10 MB");return}
  stopCamera();
  const reader=new FileReader();
  reader.onload=()=>setSelectedImage(reader.result,file);
  reader.onerror=()=>toast("Could not read the selected image");
  reader.readAsDataURL(file);
  e.target.value="";
});
$("#profilePhotoInput")?.addEventListener("change",e=>{
  const file=e.target.files[0];
  e.target.value="";
  if(file)readProfilePhoto(file);
});
$("#profileForm [name='name']")?.addEventListener("input",e=>renderProfileAvatars(e.target.value));
const uploadZone=$("#uploadZone");
$("#externalCameraSelect")?.addEventListener("change",event=>{
  if(event.target.value)startCamera(event.target.value);
});
$("#cameraFacingSelect")?.addEventListener("change",()=>{
  if($("#cameraStream").srcObject)startCamera();
});
["dragenter","dragover"].forEach(type=>uploadZone?.addEventListener(type,e=>{e.preventDefault();uploadZone.style.borderColor="#276749"}));
["dragleave","drop"].forEach(type=>uploadZone?.addEventListener(type,e=>{e.preventDefault();uploadZone.style.borderColor="#bbc7bf"}));
uploadZone?.addEventListener("drop",e=>{
  const file=e.dataTransfer.files[0];if(!file)return;
  if(!file.type.startsWith("image/")||file.size>10*1024*1024){toast("Choose an image up to 10 MB");return}
  const dt=new DataTransfer();dt.items.add(file);$("#imageInput").files=dt.files;$("#imageInput").dispatchEvent(new Event("change"));
});
async function showExternalCameras(){
  const mediaDevices=navigator.mediaDevices;
  if(!mediaDevices?.enumerateDevices||!mediaDevices?.getUserMedia){
    toast("This browser cannot access cameras. Use a current browser over HTTPS or localhost.");
    return;
  }
  let permissionStream=null;
  try{
    if(!$("#cameraStream").srcObject)permissionStream=await mediaDevices.getUserMedia({video:true,audio:false});
    const cameras=(await mediaDevices.enumerateDevices()).filter(device=>device.kind==="videoinput");
    if(!cameras.length){
      $("#externalCameraNote").hidden=false;
      toast("No browser-visible camera found. Pair it first if it is an external camera.");
      return;
    }
    const select=$("#externalCameraSelect");
    select.replaceChildren(new Option("Choose a device camera",""));
    cameras.forEach((camera,index)=>{
      select.add(new Option(camera.label||`Camera ${index+1}`,camera.deviceId));
    });
    $("#externalCameraNote").hidden=false;
    select.hidden=false;
    toast("Choose a camera exposed to this browser");
  }catch(error){
    const message=error.name==="NotAllowedError"
      ?"Camera permission was denied. Allow camera access in browser settings."
      :error.name==="NotFoundError"
        ?"No camera is connected to this device."
        :"Could not list cameras exposed to this browser";
    toast(message);
  }finally{
    permissionStream?.getTracks().forEach(track=>track.stop());
  }
}
async function startCamera(deviceId){
  stopCamera();
  $("#previewWrap").hidden=true;$("#uploadEmpty").hidden=true;$("#cameraCapture").hidden=false;
  $("#analysisResult").hidden=true;$("#inspectionReferencePanel").hidden=true;$("#runInspectionButton").disabled=true;
  currentInspectionResult=null;
  try{
    if(!navigator.mediaDevices?.getUserMedia)throw new Error("Camera access requires HTTPS or localhost in a supported browser.");
    const facingMode=$("#cameraFacingSelect")?.value||"environment";
    const video=deviceId?{deviceId:{exact:deviceId}}:{facingMode:{ideal:facingMode}};
    const stream=await navigator.mediaDevices.getUserMedia({video,audio:false});
    $("#cameraStream").srcObject=stream;$("#cameraStream").hidden=false;$("#retakeButton").hidden=true;toast("Camera ready");
  }catch(error){
    $("#cameraCapture").hidden=true;$("#cameraStream").hidden=true;
    if(photoSamples[activePhotoIndex])$("#previewWrap").hidden=false;
    else $("#uploadEmpty").hidden=false;
    updatePhotoWorkflow();
    const message=error.name==="NotAllowedError"
      ?"Camera permission was denied."
      :error.name==="NotFoundError"||error.name==="OverconstrainedError"
        ?"Selected camera is unavailable."
        :error.name==="NotReadableError"
          ?"Camera is busy in another app. Close it and retry."
          :error.message||"Camera could not be opened.";
    toast(message);
  }
}
function stopCamera(){
  const video=$("#cameraStream");
  if(video?.srcObject)video.srcObject.getTracks().forEach(track=>track.stop());
  if(video){video.srcObject=null;video.hidden=true}
  const controls=$("#cameraCapture");if(controls)controls.hidden=true;
}
function captureCameraImage(){
  const video=$("#cameraStream");
  if(!video.videoWidth||!video.videoHeight){toast("Camera is not ready yet");return}
  const canvas=document.createElement("canvas");
  canvas.width=video.videoWidth;canvas.height=video.videoHeight;
  canvas.getContext("2d").drawImage(video,0,0,canvas.width,canvas.height);
  canvas.toBlob(blob=>{
    if(!blob){toast("Could not capture the camera image");return}
    const imageData=canvas.toDataURL("image/jpeg",.82);
    stopCamera();
    setSelectedImage(imageData,{name:"camera-capture.jpg",size:blob.size,type:"image/jpeg"});
    toast("Photo captured · ready for backend inspection");
  },"image/jpeg",.82);
}
function saveInspectionResult(result=currentInspectionResult){
  if(!result){toast("Run a demo inspection before saving");return}
  const record={
    ...result,
    id:result.inspection_id,
    date:new Date(result.inspection_timestamp).toLocaleString(),
    vegetable:result.detected_vegetable,
    batch:result.batch_id,
    grade:result.quality_grade,
    score:result.quality_score,
    defect_percentage:result.defective_percentage,
    status:"Inspected"
  };
  const previousInspections=data.inspections;
  data.inspections=[record,...data.inspections.filter(item=>item.inspection_id!==record.inspection_id&&item.id!==record.inspection_id)];
  try{
    const saved=data.inspections.filter(item=>item.result_status==="Demo Analysis").map(({original_image,detection_image,photos,...item})=>item);
    localStorage.setItem("vegai-inspections",JSON.stringify(saved));
    const button=$("#saveInspectionButton");
    if(button){
      button.disabled=true;
      button.innerHTML='<i data-lucide="check"></i> Saved in History';
      lucide.createIcons();
    }
    saveInspectionPdf(record)
      .then(()=>toast("Inspection and PDF saved in history"))
      .catch(error=>toast(`Inspection saved, but PDF could not be saved: ${error.message}`));
    return true;
  }catch(error){
    data.inspections=previousInspections;
    const button=$("#saveInspectionButton");
    if(button){button.disabled=false;button.innerHTML='<i data-lucide="save"></i> Retry History Save';lucide.createIcons()}
    toast("Analysis complete, but history could not be saved; browser storage may be full");
    return false;
  }
}
async function shareInspectionResult(){
  if(!currentInspectionResult){toast("Run a demo inspection before sharing");return}
  const result=currentInspectionResult;
  const text=`VegAI inspection · ${result.detected_vegetable} · Batch ${result.batch_id} · ${result.quality_score}/100 · ${result.quality_grade} · ${new Date(result.inspection_timestamp).toLocaleString()} · Illustrative demo result, not AI inference.`;
  try{
    if(navigator.share){
      await navigator.share({title:"VegAI inspection report",text});
      toast("Inspection shared");
      return;
    }
    if(navigator.clipboard?.writeText){
      await navigator.clipboard.writeText(text);
      toast("Inspection summary copied to clipboard");
      return;
    }
    toast("Sharing is unavailable in this browser");
  }catch(error){
    if(error.name!=="AbortError")toast("Could not share the inspection");
  }
}
$("#analyticsReset")?.addEventListener("click",()=>{$("#analyticsRange").value="30";$("#analyticsVegetable").value="all";$("#analyticsGrade").value="all";destroyViewCharts();renderAnalytics()});
$("#analyticsRange")?.addEventListener("change",()=>{destroyViewCharts();renderAnalytics()});
$("#analyticsVegetable")?.addEventListener("change",()=>{destroyViewCharts();renderAnalytics()});
$("#analyticsGrade")?.addEventListener("change",()=>{destroyViewCharts();renderAnalytics()});
function destroyViewCharts(){while(charts.length)charts.pop().destroy()}
$("#storageBatchSelect")?.addEventListener("change",()=>{const batchId=$("#storageBatchSelect").value;destroyViewCharts();drawStorageChart(batchId);renderStorageTimeline(batchId);renderStorageInspectionReports(batchId)});
$("#batchSearch")?.addEventListener("input",()=>renderBatches());
$("#batchGradeFilter")?.addEventListener("change",()=>renderBatches());
$("#batchStatusFilter")?.addEventListener("change",()=>renderBatches());
$("#batchSort")?.addEventListener("change",()=>renderBatches());
$("#historySearch")?.addEventListener("input",()=>renderHistory());
$("#historyVegetable")?.addEventListener("change",()=>renderHistory());
$("#historyReviewStatus")?.addEventListener("change",()=>renderHistory());
$("#historyStatus")?.addEventListener("change",()=>renderHistory());
$("#historyFromDate")?.addEventListener("change",()=>renderHistory());
$("#historyToDate")?.addEventListener("change",()=>renderHistory());
$("#historySort")?.addEventListener("change",()=>renderHistory());
$("#alertCategory")?.addEventListener("change",renderAlerts);
$("#alertReadFilter")?.addEventListener("change",renderAlerts);
$("#datasetSearch")?.addEventListener("input",renderDataset);
$("#inspectionReferenceSelect")?.addEventListener("change",e=>renderInspectionReferences(e.target.value));
$("#datasetUpload")?.addEventListener("change",e=>readDatasetImages(e.target.files));
$("#qrBatchSelect")?.addEventListener("change",updateQr);
$("#dashboardPeriod")?.addEventListener("change",()=>{destroyViewCharts();renderOverview()});
$("#trendSegment")?.addEventListener("click",e=>{if(!e.target.matches("button"))return;$$("#trendSegment button").forEach(b=>b.classList.remove("active"));e.target.classList.add("active");destroyViewCharts();renderAnalytics()});
$("#modalBackdrop")?.addEventListener("click",e=>{if(e.target.id==="modalBackdrop")closeModal()});
$("#inspectionForm")?.addEventListener("input",e=>{
  if(e.target.id==="inspectionLocation")e.target.dataset.userEdited="true";
  updatePhotoWorkflow();
});

localData();
setupLiveInspectionLabels();
renderPhotoSlots();
renderAlerts();
checkStorageDangerAlerts();
renderOverview();
const sharedInspectionId=new URLSearchParams(window.location.search).get("inspection_id");
refreshLiveInspectionData().then(()=>{
  if(sharedInspectionId){
    if(liveDataError)toast(`Could not load QR inspection: ${liveDataError}`);
    else showInspectionDetails(sharedInspectionId);
  }
});
setInterval(()=>{
  if(document.visibilityState!=="visible")return;
  if($("#dashboard-view").classList.contains("active")||$("#history-view").classList.contains("active")){
    refreshLiveInspectionData();
  }
},5000);
lucide.createIcons();
