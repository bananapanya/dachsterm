use super::*;
#[test]
fn wsdl_ports_generate_versioned_headers_and_schema_envelopes() {
    let raw = r#"<definitions xmlns="http://schemas.xmlsoap.org/wsdl/" xmlns:s="http://schemas.xmlsoap.org/wsdl/soap/" xmlns:t="urn:orders" targetNamespace="urn:orders">
        <types><schema xmlns="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:orders" elementFormDefault="qualified">
        <element name="Quote"><complexType><sequence><element name="sku" minOccurs="0" maxOccurs="unbounded"/></sequence></complexType></element></schema></types>
        <message name="m"><part name="payload" element="t:Quote"/></message><portType name="iface"><operation name="quote"><input message="t:m"/><output message="t:m"/></operation></portType>
        <binding name="b" type="t:iface"><s:binding/><operation name="quote"><s:operation soapAction="urn:quote"/></operation></binding>
        <service name="Orders"><port name="OrderPort" binding="t:b"><s:address location="https://example.invalid/order"/></port></service>
        </definitions>"#;
    for (ns, version) in [(S11, "1.1"), (S12, "1.2")] {
        let mut report = Report::default();
        let plan = convert(&raw.replace(S11, ns), None, &mut report).unwrap();
        let port = &plan.items[0].children.as_ref().unwrap()[0];
        let doc = &port.children.as_ref().unwrap()[0].meta;
        assert_eq!(doc["soap"]["version"], version);
        assert_eq!(doc["operationId"], "{urn:orders}Orders/OrderPort/quote");
        let e = parse_xml(doc["body"]["text"].as_str().unwrap()).unwrap();
        assert_eq!(
            e.descendants()
                .filter(|n| n.has_tag_name(("urn:orders", "sku")))
                .count(),
            1
        );
        assert!(
            doc["examples"][0]["body"]
                .as_str()
                .unwrap()
                .contains("optional")
        );
        assert_eq!(
            doc["headers"].as_array().unwrap().len(),
            if version == "1.1" { 2 } else { 1 }
        );
        assert!(report.issues.is_empty());
    }
}
