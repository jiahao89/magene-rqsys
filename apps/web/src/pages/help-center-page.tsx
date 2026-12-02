// 帮助与文档聚合页：将「使用指南」「SOP 与培训」「产品介绍」统一收敛为一处入口，保留历史深链（#guide / #sop / #product-intro）兼容。
import { useEffect, useState } from "react";
import { Tabs as ArcoTabs } from "@arco-design/web-react";
import { AccessibleTabs } from "../panel-shared";
import type { WorkbenchTab } from "../workbench-routing";
import GuidePanel from "./guide-page";
import SopPanel from "./sop-page";
import ProductIntroPanel from "./product-intro-page";

type HelpTab = "guide" | "sop" | "intro";

function resolveHelpTab(initialTab?: WorkbenchTab | null): HelpTab {
  if (initialTab === "sop") return "sop";
  if (initialTab === "intro") return "intro";
  return "guide";
}

export function HelpCenterPanel({ initialTab }: { initialTab?: WorkbenchTab | null }) {
  const [activeTab, setActiveTab] = useState<HelpTab>(() => resolveHelpTab(initialTab));

  useEffect(() => {
    if (initialTab === "guide" || initialTab === "sop" || initialTab === "intro") {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  return (
    <div className="composite-page help-center-page">
      <AccessibleTabs label="帮助与文档分类" activeTab={activeTab} onChange={(key) => setActiveTab(key as HelpTab)} destroyOnHide={false}>
        <ArcoTabs.TabPane key="guide" title="使用指南">
          <GuidePanel />
        </ArcoTabs.TabPane>
        <ArcoTabs.TabPane key="sop" title="SOP 与培训">
          <SopPanel />
        </ArcoTabs.TabPane>
        <ArcoTabs.TabPane key="intro" title="产品介绍">
          <ProductIntroPanel />
        </ArcoTabs.TabPane>
      </AccessibleTabs>
    </div>
  );
}

export default HelpCenterPanel;
